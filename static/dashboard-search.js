(() => {
  const dock = document.querySelector('.sidebar');
  const desktop = document.querySelector('.desktop-search-slot');
  const template = document.getElementById('dashboard-search-ui');
  if (!dock || !desktop || !template) return;

  const ui = template.content.cloneNode(true);
  const button = ui.querySelector('.dashboard-search-trigger');
  const surface = ui.querySelector('.dashboard-search-surface');
  const field = ui.querySelector('.dashboard-search-field');
  const rim = ui.querySelector('.dashboard-search-rim-sweep');
  const optics = ui.querySelector('.dashboard-search-optics');
  const lensSample = optics.querySelector('.dashboard-search-lens-sample');
  const backdrop = document.querySelector('main.main-content');
  const lensDefs = document.getElementById('dashboard-search-lens-definitions');
  const dismiss = document.querySelector('.dashboard-search-dismiss');
  const answers = document.querySelector('.dashboard-search-results');
  const matches = answers.querySelector('.dashboard-search-matches');
  const input = field.querySelector('input');
  const submit = field.querySelector('.dashboard-search-submit');
  const nav = dock.querySelector('.sidebar-nav');
  const footer = dock.querySelector('.sidebar-footer');
  const mobile = matchMedia('(max-width: 820px)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const reducedTransparency = matchMedia('(prefers-reduced-transparency: reduce)');
  const viewport = window.visualViewport;
  dock.classList.add('mobile-dock-search');
  let host;
  let controls;
  let mode = 'dock';
  let motion = null;
  let suggestionTimer, suggestionRequest;
  let viewportFrame;
  let lensCopy, lensSize, scrollFrame, settleBy;
  const pad = 18;

  function filterNode(name, attributes) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  }

  function fitLensFilter(width, height) {
    if (lensSize === `${width}/${height}`) return;
    const map = document.createElement('canvas');
    map.width = width;
    map.height = height;
    const context = map.getContext('2d');
    if (!context) return;
    const image = context.createImageData(width, height);
    const radius = (height - 2 * pad) / 2;
    const halfFlat = Math.max(0, width / 2 - pad - radius);
    const bevel = Math.min(19, radius * .58);
    const range = 104;

    for (let row = 0; row < height; row++) {
      const y = row + .5 - height / 2;
      for (let col = 0; col < width; col++) {
        const x = col + .5 - width / 2;
        const curveX = Math.sign(x) * Math.max(0, Math.abs(x) - halfFlat);
        const length = Math.hypot(curveX, y);
        const distance = radius - length;
        const normalX = length ? curveX / length : 0;
        const normalY = length ? y / length : 0;
        const cap = Math.abs(normalX);
        const progress = Math.max(0, Math.min(1, distance / bevel));
        const rolloff = distance < 0 ? Math.max(0, 1 + distance / pad) : Math.pow(1 - progress, 1.65);
        const curve = (22 + 20 * cap) * rolloff;
        const dx = -.045 * x * progress - normalX * curve;
        const dy = -.105 * y * progress - normalY * curve;
        const edgeClarity = .72 * (.6 + .4 * cap) * rolloff;
        const index = (row * width + col) * 4;
        image.data[index] = Math.round(255 * (.5 + dx / range));
        image.data[index + 1] = Math.round(255 * (.5 + dy / range));
        image.data[index + 2] = Math.round(255 * edgeClarity);
        image.data[index + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
    const filter = filterNode('filter', {id:'dashboard-search-curved-glass', x:0,y:0,width,height,
      filterUnits:'userSpaceOnUse', primitiveUnits:'userSpaceOnUse','color-interpolation-filters':'sRGB'});
    // Red and green bend the live backdrop. Blue preserves detail on the bevel.
    filter.append(
      filterNode('feImage', {href:map.toDataURL(),x:0,y:0,width,height,preserveAspectRatio:'none',result:'refraction'}),
      filterNode('feDisplacementMap', {in:'SourceGraphic',in2:'refraction',scale:range,
        xChannelSelector:'R',yChannelSelector:'G',result:'bent'}),
      filterNode('feGaussianBlur', {in:'bent',stdDeviation:1.65,edgeMode:'duplicate',result:'softened'}),
      filterNode('feColorMatrix', {in:'refraction',type:'matrix',
        values:'0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0',result:'bevelMask'}),
      filterNode('feComposite', {in:'bent',in2:'bevelMask',operator:'in',result:'bevel'}),
      filterNode('feComposite', {in:'bevel',in2:'softened',operator:'over'})
    );
    lensDefs.replaceChildren(filter);
    lensSample.style.setProperty('--dashboard-search-lens-filter','url(#dashboard-search-curved-glass)');
    lensSize = `${width}/${height}`;
  }

  function alignLens() {
    if (!lensCopy) return;
    const source = backdrop.getBoundingClientRect();
    const sample = lensSample.getBoundingClientRect();
    lensCopy.style.transform = `translate3d(${source.left - sample.left}px,${source.top - sample.top}px,0)`;
    if (host === desktop) lensCopy.scrollTop = backdrop.scrollTop;
  }

  function trackLens(time) {
    scrollFrame = null;
    if (mode === 'dock' || !lensCopy) return;
    alignLens();
    if (time < settleBy) scrollFrame = requestAnimationFrame(trackLens);
  }

  function queueLensTracking() {
    if (mode === 'dock' || !lensCopy) return;
    settleBy = performance.now() + 240;
    if (!scrollFrame) scrollFrame = requestAnimationFrame(trackLens);
  }

  function showLens() {
    if (reducedTransparency.matches) return;
    clearLens();
    surface.style.setProperty('--dashboard-search-optics-width', `${host.clientWidth}px`);
    lensCopy = backdrop.cloneNode(true);
    lensCopy.classList.add('dashboard-search-lens-copy');
    lensCopy.querySelector('#step-dept')?.setAttribute('data-lens-departments', '');
    lensCopy.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
    lensCopy.querySelectorAll('script, iframe, .notification-panel').forEach(node => node.remove());
    const source = backdrop.getBoundingClientRect();
    lensCopy.style.width = `${source.width}px`;
    if (host === desktop) lensCopy.style.height = `${source.height}px`;
    lensCopy.style.margin = '0';
    lensCopy.style.color = getComputedStyle(backdrop).color;
    lensSample.style.backgroundColor = getComputedStyle(backdrop).backgroundColor;
    lensSample.replaceChildren(lensCopy);
    fitLensFilter(lensSample.offsetWidth, lensSample.offsetHeight);
    alignLens();
    optics.dataset.ready = '';
  }

  function updateMode(next) {
    mode = next;
    host.dataset.searchMode = next;
  }

  function setControlsInert(inert) {
    button.inert = inert;
    if (host === dock) nav.inert = footer.inert = inert;
  }

  function positionResults() {
    const spacing = parseFloat(getComputedStyle(dock).bottom);
    const bottom = `${spacing + dock.offsetHeight + 10}px`;
    answers.style.bottom = dismiss.style.bottom = bottom;
  }

  function clearSuggestions() {
    clearTimeout(suggestionTimer);
    suggestionRequest?.abort();
    answers.hidden = true;
    matches.replaceChildren();
  }

  function showResults() {
    const query = input.value.trim();
    submit.hidden = !query;
    clearSuggestions();
    if (query.length < 2) return;

    suggestionTimer = setTimeout(async () => {
      const request = new AbortController();
      suggestionRequest = request;
      const url = new URL(answers.dataset.url, document.baseURI);
      url.searchParams.set('q', query);
      try {
        const response = await fetch(url, {signal:request.signal});
        if (!response.ok) return;
        const {items} = await response.json();
        if (request.signal.aborted || mode !== 'search' || !items.length) return;
        for (const {title, category} of items) {
          const item = document.createElement('li');
          const subtitle = document.createElement('small');
          item.textContent = title;
          subtitle.textContent = category;
          item.append(subtitle);
          matches.append(item);
        }
        answers.hidden = false;
      } catch {
        // Suggestions are optional. The form can still submit the full search.
      } finally {
        if (suggestionRequest === request) suggestionRequest = undefined;
      }
    }, 280);
  }

  function clearLens() {
    delete optics.dataset.ready;
    lensSample.replaceChildren();
    lensCopy = undefined;
  }

  function updateViewport() {
    viewportFrame = undefined;
    if (mode === 'dock') return;
    if (host === dock) {
      const keyboardOffset = viewport && viewport.scale === 1
        ? Math.max(0, innerHeight - viewport.height - viewport.offsetTop) : 0;
      dock.style.setProperty('--search-keyboard-offset', `${keyboardOffset}px`);
      positionResults();
    }
    if (mode === 'search' && lensCopy && host.clientWidth !== optics.offsetWidth) showLens();
    else alignLens();
  }

  function queueViewportUpdate() {
    if (!viewportFrame) viewportFrame = requestAnimationFrame(updateViewport);
  }

  async function animate(open, {focusInput = false, restoreFocus = true} = {}) {
    if (mode !== (open ? 'dock' : 'search')) return;
    const onDesktop = host === desktop;
    const width = host.offsetWidth;
    const compress = 'cubic-bezier(.31,.36,.25,1)';
    const expand = 'cubic-bezier(.42,0,.30,1)';
    const release = 'cubic-bezier(.22,.64,.23,1)';
    const duration = onDesktop ? (open ? 760 : 620) : (open ? 1540 : 1280);
    const options = {duration, fill:'both', direction:open ? 'normal' : 'reverse'};
    // Keep the slot fixed while the desktop button expands or the mobile dock contracts.
    const fullWidth = 'calc(100% + 2px)';
    const closedWidth = 'var(--desktop-search-button-width)';
    const compactWidth = `${Math.min(width, Math.max(88, width * .24, host.offsetHeight + 14))}px`;
    clearSuggestions();
    dismiss.hidden = true;
    if (!open) input.blur();
    setControlsInert(true);
    field.inert = true;
    updateMode(open ? 'opening' : 'closing');
    const animations = [];
    motion = animations;
    if (open) {
      const openingHost = host;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (host === openingHost && (motion === animations || mode === 'search')) showLens();
      }));
    }
    if (!reduced.matches && typeof surface.animate === 'function') {
      const widthFrames = onDesktop ? [
        {offset:0, width:closedWidth, easing:release},
        {offset:.9, width:fullWidth},
        {offset:1, width:fullWidth},
      ] : [
        {offset:0, width:fullWidth, easing:compress},
        {offset:.38, width:compactWidth},
        {offset:.52, width:compactWidth, easing:expand},
        {offset:1, width:fullWidth},
      ];
      animations.push(surface.animate(widthFrames, options));
      if (!onDesktop) animations.push(host.animate([
        {offset:0, '--dashboard-search-glass-mix':'0'},
        {offset:.55, '--dashboard-search-glass-mix':'0', easing:expand},
        {offset:.96, '--dashboard-search-glass-mix':'1'},
        {offset:1, '--dashboard-search-glass-mix':'1'}
      ], options));
      if (!reducedTransparency.matches) animations.push(optics.animate([
        {offset:0,opacity:0},
        {offset:.65,opacity:0,easing:release},
        {offset:.97,opacity:1},
        {offset:1,opacity:1}
      ], options));
      controls.forEach(control => {
        animations.push(control.animate([
          {offset:0,opacity:1,easing:'ease-out'},
          {offset:.13,opacity:0},
          {offset:1,opacity:0}
        ],options));
      });
      animations.push(rim.animate([
        {offset:0,opacity:0,'--dashboard-search-rim-travel':'0%'},
        {offset:.54,opacity:0,'--dashboard-search-rim-travel':'0%',easing:expand},
        {offset:.70,opacity:.72,'--dashboard-search-rim-travel':'16%',easing:expand},
        {offset:.91,opacity:.52,'--dashboard-search-rim-travel':'43%'},
        {offset:1,opacity:0,'--dashboard-search-rim-travel':'47%'}
      ],options));
      animations.push(field.animate([
        {offset:0,opacity:0,visibility:'hidden'},
        {offset:.84,opacity:0,visibility:'visible',easing:release},
        {offset:.99,opacity:1,visibility:'visible'},
        {offset:1,opacity:1,visibility:'visible'}
      ],options));
      await animations[0].finished.catch(() => {});
    }
    if (motion !== animations) return;
    motion = null;
    updateMode(open ? 'search' : 'dock');
    animations.forEach(animation => animation.cancel());
    setControlsInert(open);
    field.inert = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      dismiss.hidden = false;
      updateViewport();
      showResults();
      if (focusInput) input.focus({preventScroll:true});
    } else {
      clearLens();
      dock.style.removeProperty('--search-keyboard-offset');
      if (restoreFocus) button.focus({preventScroll:true});
    }
  }

  function configure() {
    if (host) {
      const pending = motion;
      motion = null;
      pending?.forEach(animation => animation.cancel());
      delete host.dataset.searchMode;
      dock.style.removeProperty('--search-keyboard-offset');
      field.inert = dismiss.hidden = true;
      setControlsInert(false);
      clearLens();
      clearSuggestions();
    }

    const onMobile = mobile.matches;
    desktop.hidden = onMobile;
    host = onMobile ? dock : desktop;
    button.classList.toggle('nav-item', onMobile);
    if (onMobile) {
      footer.append(button);
      template.before(answers, dismiss);
      controls = [...dock.querySelectorAll('.nav-item, .mobile-dock-indicator')];
    } else {
      desktop.append(button, answers, dismiss);
      answers.style.removeProperty('bottom');
      dismiss.style.removeProperty('bottom');
      controls = [button];
    }
    host.append(surface, field);
    button.hidden = false;
    button.setAttribute('aria-expanded', 'false');
    updateMode('dock');
    // Warm the filter before the first tap. Capture the live backdrop once motion starts.
    if (!reducedTransparency.matches && window.requestIdleCallback) {
      requestIdleCallback(() => {
        if (mode === 'dock') fitLensFilter(host.clientWidth + 2 * pad, host.clientHeight + 2 * pad);
      });
    }
  }

  button.addEventListener('click', event => animate(true, {focusInput:host === desktop || event.detail === 0}));
  dismiss.addEventListener('click', () => animate(false));
  document.addEventListener('click', event => {
    if (mode !== 'search' || event.target === dismiss || host.contains(event.target) || answers.contains(event.target)) return;
    if (host === dock) {
      event.preventDefault();
      event.stopPropagation();
    }
    animate(false, {restoreFocus:host === dock});
  }, true);
  input.addEventListener('input', showResults);
  field.addEventListener('submit', event => {
    input.value = input.value.trim();
    if (!input.value) event.preventDefault();
    else clearSuggestions();
  });
  window.addEventListener('pageshow', () => { if (mode === 'search') { updateViewport(); showResults(); } });
  window.addEventListener('keydown', event => { if (event.key === 'Escape') animate(false); });
  window.addEventListener('resize', queueViewportUpdate);
  viewport?.addEventListener('resize', queueViewportUpdate);
  viewport?.addEventListener('scroll', queueViewportUpdate);
  window.addEventListener('scroll', queueLensTracking, {passive:true});
  window.addEventListener('scrollend', queueLensTracking, {passive:true});
  backdrop.addEventListener('scroll', queueLensTracking, {passive:true});
  mobile.addEventListener('change', configure);
  configure();
})();
