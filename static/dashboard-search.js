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
  const reflection = ui.querySelector('.dashboard-search-reflection');
  const optics = ui.querySelector('.dashboard-search-optics');
  const lensSample = optics.querySelector('.dashboard-search-lens-sample');
  const backdrop = document.querySelector('main.main-content');
  const lensDefs = document.getElementById('dashboard-search-lens-definitions');
  const dismiss = document.querySelector('.dashboard-search-dismiss');
  const tutorial = document.querySelector('.dashboard-search-tutorial');
  const tutorialKey = `bookshelf_search_tutorial_seen:${tutorial.dataset.account}`;
  const answers = document.querySelector('.dashboard-search-results');
  const example = answers.querySelector('.dashboard-search-example');
  const matches = answers.querySelector('.dashboard-search-matches');
  const input = field.querySelector('input');
  const submit = field.querySelector('.dashboard-search-submit');
  const nav = dock.querySelector('.sidebar-nav');
  const footer = dock.querySelector('.sidebar-footer');
  const mobile = matchMedia('(max-width: 820px)');
  const hover = matchMedia('(hover: hover)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const reducedTransparency = matchMedia('(prefers-reduced-transparency: reduce)');
  const viewport = window.visualViewport;
  dock.classList.add('mobile-dock-search');
  let host;
  let controls;
  let mode = 'dock';
  let tutorialDismissed = false, tutorialSearch = false;
  let motion = null;
  let suggestionTimer, suggestionRequest;
  let viewportFrame;
  let keyboardOffset = 0, resultsDockHeight;
  let lensCopy, lensSize, lensDisplacement, scrollFrame, settleBy, lensRefresh;
  let reflectionPointer, reflectionFrame, reflectionTime;
  let reflectionRight = 54, reflectionY = 26, reflectionStrength = 0;
  const pad = 18;
  const baseDisplacement = 104;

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
        image.data[index] = Math.round(255 * (.5 + dx / baseDisplacement));
        image.data[index + 1] = Math.round(255 * (.5 + dy / baseDisplacement));
        image.data[index + 2] = Math.round(255 * edgeClarity);
        image.data[index + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
    const filter = filterNode('filter', {id:'dashboard-search-curved-glass', x:0,y:0,width,height,
      filterUnits:'userSpaceOnUse', primitiveUnits:'userSpaceOnUse','color-interpolation-filters':'sRGB'});
    lensDisplacement = filterNode('feDisplacementMap', {in:'SourceGraphic', in2:'refraction',
      scale:baseDisplacement, xChannelSelector:'R', yChannelSelector:'G', result:'bent'});
    // Red and green bend the live backdrop. Blue preserves detail on the bevel.
    filter.append(
      filterNode('feImage', {href:map.toDataURL(),x:0,y:0,width,height,preserveAspectRatio:'none',result:'refraction'}),
      lensDisplacement,
      filterNode('feGaussianBlur', {in:'bent',stdDeviation:1.65,edgeMode:'duplicate',result:'softened'}),
      filterNode('feColorMatrix', {in:'refraction',type:'matrix',
        values:'0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0',result:'bevelMask'}),
      filterNode('feComposite', {in:'bent',in2:'bevelMask',operator:'in',result:'bevel'}),
      filterNode('feComposite', {in:'bevel',in2:'softened',operator:'over'})
    );
    lensDefs.replaceChildren(filter);
    updateDisplacement();
    lensSample.style.setProperty('--dashboard-search-lens-filter','url(#dashboard-search-curved-glass)');
    lensSize = `${width}/${height}`;
  }

  function alignLens() {
    if (!lensCopy) return;
    const source = backdrop.getBoundingClientRect();
    const sample = lensSample.getBoundingClientRect();
    lensCopy.style.transform = `translate3d(${source.left - sample.left}px,${source.top - sample.top}px,0)`;
    if (host === desktop) {
      const width = `${source.width}px`;
      const height = `${source.height}px`;
      if (lensCopy.style.width !== width) lensCopy.style.width = width;
      if (lensCopy.style.height !== height) lensCopy.style.height = height;
      lensCopy.scrollTop = backdrop.scrollTop;
    }
  }

  function trackLens(time) {
    scrollFrame = null;
    if ((mode === 'dock' && host === dock) || !lensCopy) return;
    alignLens();
    if (time < settleBy) scrollFrame = requestAnimationFrame(trackLens);
  }

  function queueLensTracking() {
    if ((mode === 'dock' && host === dock) || !lensCopy) return;
    if (host === dock) {
      queueViewportUpdate();
      return;
    }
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

  function queueDesktopLensRefresh() {
    if (host !== desktop || reducedTransparency.matches || lensRefresh) return;
    lensRefresh = requestAnimationFrame(() => {
      lensRefresh = undefined;
      if (host === desktop) showLens();
    });
  }

  function updateDisplacement() {
    if (!lensDisplacement) return;
    const scale = (baseDisplacement + 13 * reflectionStrength).toFixed(1);
    if (lensDisplacement.getAttribute('scale') !== scale) lensDisplacement.setAttribute('scale', scale);
  }

  function queueReflection() {
    if (!reflectionFrame) reflectionFrame = requestAnimationFrame(paintReflection);
  }

  function paintReflection(time) {
    reflectionFrame = undefined;
    const rect = surface.getBoundingClientRect();
    const pointer = reflectionPointer;
    const inside = pointer && pointer.x >= rect.left && pointer.x <= rect.right &&
      pointer.y >= rect.top && pointer.y <= rect.bottom;
    // The right edge stays fixed through the morph, so the light stays under a stationary cursor.
    const right = inside ? rect.right - pointer.x : reflectionRight;
    const y = inside ? pointer.y - rect.top : reflectionY;
    const strength = inside ? 1 : 0;
    const elapsed = reflectionTime === undefined ? 16 : Math.min(40, time - reflectionTime);
    const ease = 1 - Math.exp(-elapsed / 48);
    reflectionRight += (right - reflectionRight) * ease;
    reflectionY += (y - reflectionY) * ease;
    reflectionStrength += (strength - reflectionStrength) * ease;
    const settled = Math.abs(right - reflectionRight) < .2 && Math.abs(y - reflectionY) < .2 &&
      Math.abs(strength - reflectionStrength) < .003;
    if (settled) {
      reflectionRight = right;
      reflectionY = y;
      reflectionStrength = strength;
    }
    reflection.style.setProperty('--glass-hover-x', `calc(100% - ${reflectionRight.toFixed(2)}px)`);
    reflection.style.setProperty('--glass-hover-right', `${reflectionRight.toFixed(2)}px`);
    reflection.style.setProperty('--glass-hover-y', `${reflectionY.toFixed(2)}px`);
    reflection.style.setProperty('--glass-hover-strength', reflectionStrength.toFixed(3));
    updateDisplacement();

    const morphing = mode === 'opening' || mode === 'closing';
    if (!inside && !morphing) reflectionPointer = undefined;
    reflectionTime = settled ? undefined : time;
    if (!settled || morphing) queueReflection();
  }

  function followPointer(event) {
    if (host !== desktop || !hover.matches || reduced.matches || reducedTransparency.matches ||
        event.pointerType === 'touch') return;
    if (!reflectionPointer && !desktop.contains(event.target) && mode !== 'opening' && mode !== 'closing') return;
    reflectionPointer = {x:event.clientX, y:event.clientY};
    queueReflection();
  }

  function releaseReflection() {
    if (!reflectionPointer && !reflectionStrength) return;
    reflectionPointer = undefined;
    queueReflection();
  }

  function resetReflection() {
    if (reflectionFrame) cancelAnimationFrame(reflectionFrame);
    reflectionPointer = reflectionFrame = reflectionTime = undefined;
    reflectionStrength = 0;
    reflection.style.removeProperty('--glass-hover-strength');
    updateDisplacement();
  }

  function updateMode(next) {
    mode = next;
    host.dataset.searchMode = next;
    if (host === desktop && (reflectionPointer || reflectionStrength)) queueReflection();
  }

  function setControlsInert(inert) {
    button.inert = inert;
    if (host === dock) nav.inert = footer.inert = inert;
  }

  function positionTutorial() {
    if (host !== dock || tutorial.hidden) return;
    const target = button.getBoundingClientRect();
    const bottom = parseFloat(getComputedStyle(dock).bottom) + dock.offsetHeight + 12;
    tutorial.style.setProperty('--tutorial-target', `${target.left + target.width / 2}px`);
    tutorial.style.setProperty('--tutorial-bottom', `${bottom}px`);
  }

  function updateTutorial() {
    try {
      tutorialDismissed ||= localStorage.getItem(tutorialKey) === 'true';
    } catch {
      // The prompt still works when browser storage is disabled.
    }
    tutorial.hidden = tutorialDismissed || mode !== 'dock';
    positionTutorial();
  }

  function dismissTutorial() {
    if (tutorialDismissed) return;
    tutorial.hidden = tutorialDismissed = true;
    try {
      localStorage.setItem(tutorialKey, 'true');
    } catch {
      // Keep the dismissal for this page even if it cannot be saved.
    }
  }

  function positionResults(dockHeight) {
    const spacing = parseFloat(getComputedStyle(dock).bottom);
    const bottom = `${spacing + dockHeight + 10}px`;
    answers.style.bottom = dismiss.style.bottom = bottom;
    resultsDockHeight = dockHeight;
  }

  function clearSuggestions() {
    clearTimeout(suggestionTimer);
    suggestionRequest?.abort();
    answers.hidden = true;
    example.hidden = true;
    matches.replaceChildren();
  }

  function showResults() {
    const query = input.value.trim();
    submit.hidden = !query;
    clearSuggestions();
    if (!query && tutorialSearch) answers.hidden = example.hidden = false;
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
    positionTutorial();
    if (mode === 'dock' && host === dock) return;
    if (host === dock) {
      const trackingKeyboard = document.activeElement === input || (mode === 'closing' && keyboardOffset > 0);
      const viewportShrink = trackingKeyboard && viewport?.scale === 1 ? innerHeight - viewport.height : 0;
      // A swipe also resizes the visual viewport as the browser toolbar moves.
      const nextOffset = viewportShrink > 120 ? Math.max(0, Math.round(viewportShrink - viewport.offsetTop)) : 0;
      const offsetChanged = nextOffset !== keyboardOffset;
      if (offsetChanged) {
        keyboardOffset = nextOffset;
        dock.style.setProperty('--search-keyboard-offset', `${keyboardOffset}px`);
      }
      const dockHeight = dock.offsetHeight;
      if (offsetChanged || resultsDockHeight !== dockHeight) positionResults(dockHeight);
    }
    if (lensCopy && host.clientWidth !== optics.offsetWidth) showLens();
    else alignLens();
  }

  function queueViewportUpdate() {
    if (!viewportFrame) viewportFrame = requestAnimationFrame(updateViewport);
  }

  async function animate(open, {focusInput = false, restoreFocus = true, fromTutorial = false} = {}) {
    if (mode !== (open ? 'dock' : 'search')) return;
    const onDesktop = host === desktop;
    if (open) dismissTutorial();
    tutorialSearch = fromTutorial;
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
    if (open && !onDesktop) {
      const openingHost = host;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (host === openingHost && (motion === animations || mode === 'search')) showLens();
      }));
    }
    // Focus during the tutorial tap so mobile browsers can open the keyboard.
    if (!reduced.matches && (onDesktop || !fromTutorial) && typeof surface.animate === 'function') {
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
      if (!onDesktop && !reducedTransparency.matches) animations.push(optics.animate([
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
      if (!onDesktop) clearLens();
      keyboardOffset = 0;
      resultsDockHeight = undefined;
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
      keyboardOffset = 0;
      resultsDockHeight = undefined;
      tutorialSearch = false;
      dock.style.removeProperty('--search-keyboard-offset');
      field.inert = dismiss.hidden = true;
      setControlsInert(false);
      resetReflection();
      clearLens();
      clearSuggestions();
    }

    const onMobile = mobile.matches;
    desktop.hidden = onMobile;
    host = onMobile ? dock : desktop;
    button.classList.toggle('nav-item', onMobile);
    if (onMobile) {
      footer.append(button);
      template.before(tutorial, answers, dismiss);
      controls = [...dock.querySelectorAll('.nav-item, .mobile-dock-indicator')];
    } else {
      desktop.append(tutorial, button, answers, dismiss);
      tutorial.style.removeProperty('--tutorial-target');
      tutorial.style.removeProperty('--tutorial-bottom');
      answers.style.removeProperty('bottom');
      dismiss.style.removeProperty('bottom');
      controls = [button];
    }
    host.append(surface, field);
    button.hidden = false;
    button.setAttribute('aria-expanded', 'false');
    updateMode('dock');
    updateTutorial();
    // Desktop keeps one optical layer mounted through the entire morph.
    if (host === desktop) {
      queueDesktopLensRefresh();
    } else if (!reducedTransparency.matches && window.requestIdleCallback) {
      requestIdleCallback(() => {
        if (mode === 'dock') fitLensFilter(host.clientWidth + 2 * pad, host.clientHeight + 2 * pad);
      });
    }
  }

  button.addEventListener('click', event => animate(true, {focusInput:host === desktop || event.detail === 0}));
  function closeTutorial() {
    dismissTutorial();
    button.focus({preventScroll:true});
  }
  tutorial.querySelector('.dashboard-search-tutorial-close').addEventListener('click', closeTutorial);
  tutorial.querySelector('.dashboard-search-tutorial-try').addEventListener('click', () => {
    animate(true, {focusInput:true, fromTutorial:true});
  });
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
  input.addEventListener('focus', queueViewportUpdate);
  input.addEventListener('blur', queueViewportUpdate);
  field.addEventListener('submit', event => {
    input.value = input.value.trim();
    if (!input.value) event.preventDefault();
    else clearSuggestions();
  });
  window.addEventListener('pageshow', () => {
    updateTutorial();
    if (mode === 'search') { updateViewport(); showResults(); }
  });
  window.addEventListener('storage', event => { if (event.key === tutorialKey) updateTutorial(); });
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (!tutorial.hidden && tutorial.contains(event.target)) closeTutorial();
    else animate(false);
  });
  window.addEventListener('resize', queueViewportUpdate);
  viewport?.addEventListener('resize', queueViewportUpdate);
  viewport?.addEventListener('scroll', queueViewportUpdate);
  window.addEventListener('scroll', queueLensTracking, {passive:true});
  window.addEventListener('scrollend', queueLensTracking, {passive:true});
  backdrop.addEventListener('scroll', queueLensTracking, {passive:true});
  backdrop.addEventListener('animationend', event => {
    if (event.target === backdrop && host === desktop) alignLens();
  });
  const flow = backdrop.querySelector('.dashboard-flow');
  if (flow) {
    new MutationObserver(queueDesktopLensRefresh).observe(flow, {
      subtree:true, childList:true, attributes:true, attributeFilter:['class', 'hidden']
    });
  }
  // Pointer targets change while the button fades out and the field takes over.
  document.addEventListener('pointermove', followPointer, {passive:true});
  document.addEventListener('pointerdown', followPointer, {passive:true});
  document.addEventListener('pointerout', event => { if (!event.relatedTarget) releaseReflection(); });
  document.addEventListener('pointercancel', releaseReflection);
  window.addEventListener('blur', releaseReflection);
  hover.addEventListener('change', resetReflection);
  reduced.addEventListener('change', resetReflection);
  reducedTransparency.addEventListener('change', () => {
    resetReflection();
    if (host !== desktop) return;
    if (reducedTransparency.matches) clearLens();
    else queueDesktopLensRefresh();
  });
  mobile.addEventListener('change', configure);
  configure();
})();
