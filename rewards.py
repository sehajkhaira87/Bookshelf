"""Every banner and badge, and the rule for who has one.

A student has what they earned, plus what they were given, minus what an administrator removed.
"""

from dataclasses import dataclass, field
import re

import badges
import streaks


KINDS = ('badge', 'banner')
CUSTOM_KEY = re.compile(r'custom-([1-9][0-9]{0,11})')
REMOVED = 'Removed by an administrator'

# How each built-in item is normally unlocked, as shown to administrators.
BADGE_RULES = {
    'card': 'Choosing a branch and semester', 'page': 'First approved upload', 'missing': 'First upload for an empty subject',
    'cat': f'{badges.APPROVED_IN_A_ROW} approved uploads in a row', 'saver': f'{badges.STUDENTS_HELPED} students download one note',
    'throne': 'Taking 1st from someone who held it for 7 days',
    **{str(count): f'{count} contributions' for count in badges.CONTRIBUTIONS},
}


@dataclass(frozen=True)
class Item:
    kind: str
    key: str
    name: str
    about: str = ''
    # Only uploaded items have these. The version is part of the picture's address.
    frame: str = ''
    version: str = ''
    removed: bool = False

    @property
    def custom(self):
        return bool(CUSTOM_KEY.fullmatch(self.key))

    @property
    def id(self):
        """The saved row of an uploaded item."""
        return int(CUSTOM_KEY.fullmatch(self.key)[1])

    @property
    def label(self):
        """For sentences, such as 'Golden hall banner'."""
        return self.name if self.name.casefold().endswith(self.kind) else f'{self.name} {self.kind}'


def _banner_rule(key):
    if key in badges.FREE_BANNERS:
        return 'Free for everyone'
    if key in badges.BANNERS:
        return f'Comes with the {badges.NAMES[key]} badge'.replace('the The', 'The')
    return f'{streaks.banner_level(key)} day streak'


BUILT_IN = {(item.kind, item.key): item for item in (
    *(Item('banner', key, name, _banner_rule(key)) for key, name in badges.BANNER_NAMES.items()),
    *(Item('badge', key, name, BADGE_RULES[key]) for key, name in badges.NAMES.items()),
)}


@dataclass(frozen=True)
class Rewards:
    """Uploaded items by key, and what administrators and gift links changed for some students."""

    items: dict = field(default_factory=dict)
    # {user_id: {('badge', '25'): True, ('banner', 'ink'): False}}, where False means removed.
    changes: dict = field(default_factory=dict)

    def item(self, kind, key):
        """Return an item that can be given or worn now, or None."""
        item = BUILT_IN.get((kind, key)) or self.items.get(key)
        return item if item and item.kind == kind and not item.removed else None

    def owned(self, user_id, earned, best_streak=0):
        """Return the badges and the banners a student has."""
        changed = self.changes.get(user_id, {})
        won = self._with_changes('badge', set(earned), changed)
        return won, self._with_changes('banner', badges.unlocked_banners(won, best_streak), changed)

    def _with_changes(self, kind, keys, changed):
        for (changed_kind, key), given in changed.items():
            if changed_kind == kind and self.item(kind, key):
                (keys.add if given else keys.discard)(key)
        return keys

    def removed(self, user_id, kind):
        return {key for (changed_kind, key), given in self.changes.get(user_id, {}).items()
                if changed_kind == kind and not given}


NO_REWARDS = Rewards()
