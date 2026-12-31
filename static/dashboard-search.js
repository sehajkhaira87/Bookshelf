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
  // Each example shows a different kind of search: material, short form, department, code.
  const searchExamples = ['sem 1 physics notes', 'dbms pyq', 'cse sem 3 notes', 'os assignment', 'btcs 502'];
  let exampleTimer;
  let viewportFrame;
  let keyboardOffset = 0, resultsDockHeight;
  let lensCopy, lensSize, lensDisplacement, scrollFrame, settleBy, lensRefresh;
  let reflectionPointer, reflectionFrame, reflectionTime;
  let reflectionRight = 54, reflectionY = 26, reflectionStrength = 0;
  const pad = 18;
  const baseDisplacement = 104;
  // iPadOS and "Request Desktop Website" report a Mac, but Macs have no touch points.
  const appleTouch = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const useGlassLens = () => appleTouch && host === dock;
  let glassLens, repaintFrame;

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

  // Safari on iPhone and iPad does not draw the SVG lens correctly. There, the page is
  // painted once into a texture and WebGL applies the same bend as fitLensFilter().
  const lensShader = `
    precision highp float;
    uniform sampler2D page;
    uniform vec2 size, offset, pageSize;
    uniform float ratio;
    vec3 bend(vec2 point) {
      vec2 fromCentre = point - size * .5;
      float radius = size.y * .5;
      float halfFlat = max(0., size.x * .5 - radius);
      float bevel = min(19., radius * .58);
      vec2 curve = vec2(sign(fromCentre.x) * max(0., abs(fromCentre.x) - halfFlat), fromCentre.y);
      float reach = length(curve);
      float edge = radius - reach;
      vec2 normal = reach > 0. ? curve / reach : vec2(0.);
      float cap = abs(normal.x);
      float progress = clamp(edge / bevel, 0., 1.);
      float rolloff = edge < 0. ? max(0., 1. + edge / 18.) : pow(1. - progress, 1.65);
      vec2 shift = -vec2(.045, .105) * fromCentre * progress - normal * (22. + 20. * cap) * rolloff;
      return vec3(shift, .72 * (.6 + .4 * cap) * rolloff);
    }
    vec3 bent(vec2 point) {
      return texture2D(page, (point + bend(point).xy - offset) / pageSize).rgb;
    }
    void main() {
      vec2 point = vec2(gl_FragCoord.x / ratio, size.y - gl_FragCoord.y / ratio);
      vec3 soft = vec3(0.);
      float total = 0.;
      for (int row = -2; row <= 2; row++) {
        for (int col = -2; col <= 2; col++) {
          vec2 step = vec2(float(col), float(row)) * 1.6;
          float weight = exp(-dot(step, step) / 5.445);
          soft += bent(point + step) * weight;
          total += weight;
        }
      }
      gl_FragColor = vec4(mix(soft / total, bent(point), bend(point).z), 1.);
    }`;

  function createGlassLens() {
    const canvas = document.createElement('canvas');
    canvas.className = 'dashboard-search-glass-canvas';
    const gl = canvas.getContext('webgl', {alpha:false, antialias:false, depth:false});
    if (!gl) return null;
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, 'attribute vec2 corner; void main() { gl_Position = vec4(corner, 0., 1.); }'],
      [gl.FRAGMENT_SHADER, lensShader]
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, 'corner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [name, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
    const uniforms = {};
    for (const name of ['size', 'offset', 'pageSize', 'ratio']) uniforms[name] = gl.getUniformLocation(program, name);
    canvas.addEventListener('webglcontextlost', () => {
      // The frosted surface underneath stays visible until search is opened again.
      glassLens = undefined;
      clearLens();
    });
    return {canvas, gl, uniforms, maxTexture:Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE))};
  }

  function opaqueBackground(node) {
    for (; node; node = node.parentElement) {
      const colour = getComputedStyle(node).backgroundColor;
      if (colour !== 'transparent' && !/, 0\)$/.test(colour)) return colour;
    }
    return '#f7f3ea';
  }

  const inlineIcons = new Map();
  function inlineIcon(node, style, width, height) {
    const copy = node.cloneNode(true);
    copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    copy.setAttribute('width', width);
    copy.setAttribute('height', height);
    copy.style.color = style.color;
    const source = new XMLSerializer().serializeToString(copy);
    if (!inlineIcons.has(source)) {
      const image = new Image();
      image.src = `data:image/svg+xml,${encodeURIComponent(source)}`;
      inlineIcons.set(source, image);
    }
    return inlineIcons.get(source);
  }

  function paintImage(context, image, x, y, width, height, fit) {
    if (!image.complete) {
      image.addEventListener('load', queueRepaint, {once:true});
      return;
    }
    const ratio = image.naturalWidth && image.naturalHeight ? image.naturalWidth / image.naturalHeight : 0;
    if (fit === 'contain' && ratio) {
      const fitted = Math.min(width, height * ratio);
      x += (width - fitted) / 2;
      y += (height - fitted / ratio) / 2;
      width = fitted;
      height = fitted / ratio;
    }
    try {
      context.drawImage(image, x, y, width, height);
    } catch {
      // A broken image is left out, as it is on the page.
    }
  }

  function paintText(context, node, style, origin) {
    const range = document.createRange();
    const lines = [];
    for (const {0:word, index} of node.data.matchAll(/\S+/g)) {
      range.setStart(node, index);
      range.setEnd(node, index + word.length);
      const rect = range.getClientRects()[0];
      if (!rect) continue;
      const line = lines.at(-1);
      if (line && Math.abs(line.top - rect.top) < 2) {
        line.text += ` ${word}`;
        line.right = rect.right;
      } else lines.push({text:word, left:rect.left, right:rect.right, top:rect.top, height:rect.height});
    }
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    context.fillStyle = style.color;
    for (const line of lines) {
      const text = style.textTransform === 'uppercase' ? line.text.toUpperCase() : line.text;
      const metrics = context.measureText(text);
      const ascent = metrics.fontBoundingBoxAscent, descent = metrics.fontBoundingBoxDescent;
      context.save();
      context.translate(line.left - origin.left, line.top - origin.top + (line.height - ascent - descent) / 2 + ascent);
      // Matching the measured width also covers letter spacing.
      context.scale((line.right - line.left) / metrics.width, 1);
      context.fillText(text, 0, 0);
      context.restore();
    }
  }

  function paintNode(context, node, origin, alpha) {
    if (node.matches('script, style, iframe, canvas, .notification-panel')) return;
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return;
    if (node !== backdrop) alpha *= Number(style.opacity);
    if (!alpha) return;
    context.globalAlpha = alpha;
    const rect = node.getBoundingClientRect();
    const x = rect.left - origin.left, y = rect.top - origin.top, {width, height} = rect;
    if (node !== backdrop && width && height) {
      const corner = style.borderTopLeftRadius;
      const radius = Math.min(width / 2, height / 2,
        corner.includes('%') ? parseFloat(corner) / 100 * Math.min(width, height) : parseFloat(corner) || 0);
      const border = style.borderTopStyle === 'none' ? 0 : parseFloat(style.borderTopWidth) || 0;
      const outline = inset => {
        context.beginPath();
        if (context.roundRect) context.roundRect(x + inset, y + inset, width - 2 * inset, height - 2 * inset, Math.max(0, radius - inset));
        else context.rect(x + inset, y + inset, width - 2 * inset, height - 2 * inset);
      };
      outline(0);
      context.fillStyle = style.backgroundColor;
      context.fill();
      const colours = style.backgroundImage.startsWith('linear-gradient') && style.backgroundImage.match(/rgba?\([^)]+\)/g);
      if (colours) {
        const gradient = context.createLinearGradient(x, y, x, y + height);
        colours.forEach((colour, index) => gradient.addColorStop(index / Math.max(1, colours.length - 1), colour));
        context.fillStyle = gradient;
        context.fill();
      }
      if (border) {
        outline(border / 2);
        context.lineWidth = border;
        context.strokeStyle = style.borderTopColor;
        context.stroke();
      }
      if (node instanceof HTMLImageElement) paintImage(context, node, x, y, width, height, style.objectFit);
      if (node instanceof SVGSVGElement) {
        paintImage(context, inlineIcon(node, style, width, height), x, y, width, height);
        return;
      }
    }
    for (const child of node.childNodes) {
      if (child.nodeType === Node.ELEMENT_NODE) paintNode(context, child, origin, alpha);
      else if (child.nodeType === Node.TEXT_NODE && child.data.trim()) {
        context.globalAlpha = alpha;
        paintText(context, child, style, origin);
      }
    }
  }

  function paintPage() {
    const {gl, uniforms, maxTexture} = glassLens;
    const origin = backdrop.getBoundingClientRect();
    const scale = Math.min(2, devicePixelRatio, maxTexture / origin.width, maxTexture / origin.height);
    const page = document.createElement('canvas');
    page.width = Math.round(origin.width * scale);
    page.height = Math.round(origin.height * scale);
    const context = page.getContext('2d');
    context.fillStyle = opaqueBackground(backdrop);
    context.fillRect(0, 0, page.width, page.height);
    context.scale(page.width / origin.width, page.height / origin.height);
    paintNode(context, backdrop, origin, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, page);
    gl.uniform2f(uniforms.pageSize, origin.width, origin.height);
    glassLens.pageHeight = origin.height;
    page.width = page.height = 0;
  }

  function queueRepaint() {
    if (repaintFrame) return;
    repaintFrame = requestAnimationFrame(() => {
      repaintFrame = undefined;
      if (!lensCopy || lensCopy !== glassLens?.canvas) return;
      paintPage();
      queueLensTracking();
    });
  }

  // Safari moves the page before scripts hear about it. On fast scrolls, aim about one
  // frame ahead so the glass does not trail behind.
  function scrollLead(track, position, limit, now) {
    const elapsed = now - track.time;
    if (elapsed >= 4) {
      const speed = elapsed < 100 ? (position - track.position) / elapsed : 0;
      // Slow down and turn faster than speeding up, to keep overshoot small.
      const slowing = speed * track.speed <= 0 || Math.abs(speed) < Math.abs(track.speed);
      track.speed += (speed - track.speed) * (slowing ? .75 : .5);
      if (Math.abs(track.speed) < .02) track.speed = 0;
      track.position = position;
      track.time = now;
    }
    // Slow scrolling already looks right, so the lead fades in with speed.
    const strength = Math.max(0, Math.min(1, (Math.abs(track.speed) - .3) / .7));
    const lead = Math.max(-40, Math.min(40, track.speed * 16 * strength));
    return Math.max(0, Math.min(limit, position + lead)) - Math.max(0, Math.min(limit, position));
  }

  function drawGlass() {
    const {canvas, gl, uniforms} = glassLens;
    const source = backdrop.getBoundingClientRect();
    if (source.height !== glassLens.pageHeight) paintPage();
    const sample = canvas.getBoundingClientRect();
    const lead = scrollLead(glassLens.track, scrollY, document.documentElement.scrollHeight - innerHeight, performance.now());
    gl.uniform2f(uniforms.offset, source.left - sample.left, source.top - sample.top - lead);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function showGlassLens() {
    glassLens ??= createGlassLens();
    if (!glassLens) return;
    const {canvas, gl, uniforms} = glassLens;
    const width = lensSample.offsetWidth, height = lensSample.offsetHeight;
    const ratio = Math.min(3, devicePixelRatio);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uniforms.size, width, height);
    gl.uniform1f(uniforms.ratio, ratio);
    glassLens.track = {position:scrollY, time:performance.now(), speed:0};
    lensCopy = canvas;
    lensSample.replaceChildren(canvas);
    paintPage();
    drawGlass();
    optics.dataset.ready = '';
  }

  function alignLens() {
    if (!lensCopy) return;
    if (lensCopy === glassLens?.canvas) {
      drawGlass();
      return;
    }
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
    const leading = lensCopy === glassLens?.canvas && glassLens.track.speed;
    if (time < settleBy || leading) scrollFrame = requestAnimationFrame(trackLens);
  }

  function queueLensTracking() {
    if ((mode === 'dock' && host === dock) || !lensCopy) return;
    if (host === dock && lensCopy !== glassLens?.canvas) {
      queueViewportUpdate();
      return;
    }
    // Drawing on for a moment also covers browsers that show each WebGL frame one draw late.
    settleBy = performance.now() + 240;
    if (!scrollFrame) scrollFrame = requestAnimationFrame(trackLens);
  }

  function showLens() {
    if (reducedTransparency.matches) return;
    clearLens();
    surface.style.setProperty('--dashboard-search-optics-width', `${host.clientWidth}px`);
    lensSample.classList.toggle('dashboard-search-glass-sample', useGlassLens());
    if (useGlassLens()) {
      showGlassLens();
      return;
    }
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

  function showSearchExamples() {
    clearInterval(exampleTimer);
    let position = 0;
    const show = () => { input.placeholder = `Try “${searchExamples[position]}”`; };
    show();
    if (reduced.matches) return;
    // Go through the list once, then rest on the first example.
    exampleTimer = setInterval(() => {
      if (mode !== 'search' || input.value) return clearInterval(exampleTimer);
      position = (position + 1) % searchExamples.length;
      show();
      if (!position) clearInterval(exampleTimer);
    }, 3000);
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
        const {items, more_url:moreUrl} = await response.json();
        if (request.signal.aborted || mode !== 'search' || !items.length) return;
        for (const {title, category, url:href} of items) {
          const item = document.createElement('li');
          const link = document.createElement('a');
          const subtitle = document.createElement('small');
          link.href = href;
          link.target = '_blank';
          link.rel = 'noopener';
          link.textContent = title;
          subtitle.textContent = category;
          link.append(subtitle);
          item.append(link);
          matches.append(item);
        }
        if (moreUrl) {
          const item = document.createElement('li');
          const link = document.createElement('a');
          item.className = 'dashboard-search-more';
          link.href = moreUrl;
          link.textContent = 'See more…';
          item.append(link);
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
      // Pick up anything on the page that was still fading when search opened.
      queueRepaint();
      showResults();
      showSearchExamples();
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
    } else if (!appleTouch && !reducedTransparency.matches && window.requestIdleCallback) {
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
