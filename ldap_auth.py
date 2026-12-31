"""Check directory credentials and read the verified identity."""

import os
import re
import ssl
from contextlib import contextmanager, suppress
from dataclasses import dataclass, field
from uuid import UUID

from ldap3 import BASE, DEREF_NEVER, NONE, SIMPLE, SUBTREE, Connection, Server, Tls
from ldap3.core.exceptions import LDAPException
from ldap3.core.results import RESULT_INVALID_CREDENTIALS, RESULT_SIZE_LIMIT_EXCEEDED, RESULT_SUCCESS
from ldap3.utils.conv import escape_filter_chars

from database import LoginUnavailableError


TIMEOUT = 5
ATTRIBUTE_NAME = re.compile(r'[A-Za-z][A-Za-z0-9-]*')
# Places a directory may keep a person's name, best first. Grouped attributes are joined.
NAME_SOURCES = (('displayName',), ('cn',), ('givenName', 'sn'), ('gecos',))
NAME_ATTRIBUTES = tuple(attribute for source in NAME_SOURCES for attribute in source)


@dataclass(frozen=True)
class LDAPIdentity:
    subject_id: str
    display_name: str | None = None
    email: str | None = None


@dataclass(frozen=True)
class LDAPAuth:
    directory_id: str
    host: str
    port: int
    security: str
    ca_file: str | None
    bind_dn: str
    bind_password: str = field(repr=False)
    search_base: str
    login_attribute: str
    id_attribute: str
    user_filter: str
    email_attribute: str | None = None
    provision_students: bool = False

    @classmethod
    def from_env(cls):
        directory_id = os.getenv('LDAP_DIRECTORY_ID', '').strip()
        host = os.getenv('LDAP_HOST', '').strip()
        security = os.getenv('LDAP_SECURITY', 'ldaps').strip().lower()
        if not 1 <= len(directory_id) <= 100:
            raise RuntimeError('Set LDAP_DIRECTORY_ID to a name of up to 100 characters.')
        if not re.fullmatch(r'[A-Za-z0-9.-]+', host):
            raise RuntimeError('Set LDAP_HOST to a host name or IPv4 address without a scheme or port.')
        if security not in {'ldaps', 'starttls'} and (security, host) != ('local', '127.0.0.1'):
            raise RuntimeError('Set LDAP_SECURITY to ldaps or starttls (local is loopback only).')

        port_value = os.getenv('LDAP_PORT', '').strip() or ('636' if security == 'ldaps' else '389')
        try:
            port = int(port_value)
        except ValueError:
            port = 0
        if not 1 <= port <= 65535:
            raise RuntimeError('Set LDAP_PORT to a port between 1 and 65535.')

        bind_dn = os.getenv('LDAP_BIND_DN', '').strip()
        bind_password = os.getenv('LDAP_BIND_PASSWORD', '')
        search_base = os.getenv('LDAP_SEARCH_BASE', '').strip()
        if not (bind_dn and bind_password and search_base):
            raise RuntimeError('Set LDAP_BIND_DN, LDAP_BIND_PASSWORD, and LDAP_SEARCH_BASE.')

        login_attribute = os.getenv('LDAP_LOGIN_ATTRIBUTE', 'uid').strip()
        id_attribute = os.getenv('LDAP_ID_ATTRIBUTE', 'entryUUID').strip()
        if not all(ATTRIBUTE_NAME.fullmatch(value) for value in (login_attribute, id_attribute)):
            raise RuntimeError('Set LDAP_LOGIN_ATTRIBUTE and LDAP_ID_ATTRIBUTE to LDAP attribute names.')
        provision_students = os.getenv('LDAP_PROVISION_STUDENTS') == '1'
        email_attribute = None
        if provision_students:
            email_attribute = os.getenv('LDAP_EMAIL_ATTRIBUTE', 'mail').strip() or None
            if email_attribute and not ATTRIBUTE_NAME.fullmatch(email_attribute):
                raise RuntimeError('Set LDAP_EMAIL_ATTRIBUTE to an LDAP attribute name.')
        user_filter = os.getenv('LDAP_USER_FILTER', '(objectClass=inetOrgPerson)').strip()
        if not (user_filter.startswith('(') and user_filter.endswith(')')):
            raise RuntimeError('Set LDAP_USER_FILTER to an LDAP filter enclosed in parentheses.')

        return cls(
            directory_id=directory_id, host=host, port=port, security=security,
            ca_file=os.getenv('LDAP_CA_FILE') or None,
            bind_dn=bind_dn, bind_password=bind_password, search_base=search_base,
            login_attribute=login_attribute, id_attribute=id_attribute, user_filter=user_filter,
            email_attribute=email_attribute, provision_students=provision_students,
        )

    def verify_login(self, username, password):
        """Return the directory identity after a successful bind as the matched user."""
        username = username.strip()
        if not username or len(username) > 254 or not password or '\x00' in password:
            return None

        try:
            tls = None if self.security == 'local' else Tls(
                validate=ssl.CERT_REQUIRED, ca_certs_file=self.ca_file, sni=self.host,
            )
            server = Server(self.host, port=self.port, use_ssl=self.security == 'ldaps',
                            tls=tls, get_info=NONE, connect_timeout=TIMEOUT)
            query = f'(&{self.user_filter}({self.login_attribute}={escape_filter_chars(username)}))'
            with self._connection(server, self.bind_dn, self.bind_password) as lookup:
                if not lookup.bind():
                    raise LoginUnavailableError('LDAP search account bind failed.')
                lookups = self._search(lookup, self.search_base, query, SUBTREE, size_limit=2,
                                       extra_attributes=NAME_ATTRIBUTES)
                if len(lookups) != 1:
                    return None
                dn = lookups[0].entry_dn
                if not dn:
                    raise LoginUnavailableError('LDAP user DN is missing.')
                subject_id = self._subject_id(lookups[0])

            with self._connection(server, dn, password) as user:
                if not user.bind():
                    if (user.result or {}).get('result') == RESULT_INVALID_CREDENTIALS:
                        return None
                    raise LoginUnavailableError('LDAP user bind could not finish.')

                # Confirm the bound DN still identifies the original directory entry.
                profile_attributes = NAME_ATTRIBUTES
                if self.email_attribute:
                    profile_attributes += (self.email_attribute,)
                matches = self._search(user, dn, query, BASE, size_limit=1, extra_attributes=profile_attributes)
                if len(matches) == 1 and self._subject_id(matches[0]) == subject_id:
                    entry = matches[0]
                    # Some directories do not let people read their own name attributes.
                    name = self._display_name(lookups[0], username) or self._display_name(entry, username)
                    return LDAPIdentity(subject_id, name, self._email(entry))
                return None
        except (LDAPException, OSError, ValueError):
            raise LoginUnavailableError('LDAP connection or search failed.') from None

    @contextmanager
    def _connection(self, server, dn, password):
        connection = Connection(
            server, user=dn, password=password, authentication=SIMPLE,
            auto_referrals=False, read_only=True, receive_timeout=TIMEOUT,
        )
        try:
            connection.open(read_server_info=False)
            if self.security == 'starttls' and not connection.start_tls(read_server_info=False):
                raise LoginUnavailableError('LDAP could not start TLS.')
            yield connection
        finally:
            if not connection.closed:
                with suppress(LDAPException, OSError):
                    connection.unbind()
            # A failed open or unbind can leave a socket attached to the connection.
            if connection.socket is not None:
                with suppress(OSError):
                    connection.socket.close()

    def _search(self, connection, base, query, scope, size_limit, extra_attributes=()):
        connection.search(
            base, query, search_scope=scope, dereference_aliases=DEREF_NEVER,
            attributes=[self.id_attribute, *extra_attributes], size_limit=size_limit, time_limit=TIMEOUT,
        )
        result = (connection.result or {}).get('result')
        if result == RESULT_SIZE_LIMIT_EXCEEDED:
            return []
        if result != RESULT_SUCCESS or any(
            item['type'] == 'searchResRef' for item in (connection.response or [])
        ):
            raise LoginUnavailableError('LDAP user lookup failed.')
        return connection.entries

    def _subject_id(self, entry):
        values = entry.entry_raw_attributes.get(self.id_attribute, [])
        if len(values) != 1:
            raise LoginUnavailableError('LDAP entry has no single stable user ID.')
        raw = bytes(values[0])
        if self.id_attribute.casefold() == 'objectguid':
            return str(UUID(bytes_le=raw))
        return str(UUID(raw.decode('ascii')))

    @staticmethod
    def _display_name(entry, username):
        """Return the person's name, skipping attributes that only repeat their CRN or login."""
        def first_name_value(attribute):
            for raw in entry.entry_raw_attributes.get(attribute, []):
                value = raw.decode('utf-8', errors='replace')
                if attribute == 'gecos':
                    value = value.split(',', 1)[0]  # The rest holds office and phone details.
                words = value.split()
                value = ' '.join(words)
                # A real name has a word without digits. A CRN or roll number does not.
                if value.casefold() != username.casefold() and any(
                    any(map(str.isalpha, word)) and not any(map(str.isdigit, word)) for word in words
                ):
                    return value
            return None

        for source in NAME_SOURCES:
            name = ' '.join(filter(None, map(first_name_value, source)))
            if name:
                return name[:255]
        return None

    def _email(self, entry):
        if not self.email_attribute:
            return None
        values = entry.entry_raw_attributes.get(self.email_attribute, [])
        if len(values) != 1:
            return None
        try:
            return values[0].decode('utf-8')
        except UnicodeDecodeError:
            return None
