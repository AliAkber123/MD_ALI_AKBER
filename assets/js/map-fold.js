(function () {
  'use strict';

  const banner = document.querySelector('[data-map-banner]');
  if (!banner) return;

  const stage = banner.querySelector('.map-banner__stage');
  const image = stage.querySelector('img');
  const canvas = stage.querySelector('canvas');
  const corners = Array.from(stage.querySelectorAll('[data-corner]'));
  const hint = banner.querySelector('figcaption');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let renderer = null;
  let unsupported = false;
  let contextLost = false;
  let drag = null;
  let preview = null;
  let fold = null;
  let target = { x: 0, y: 0 };
  let pull = { x: 0, y: 0 };
  let frame = 0;
  let lastFrame = 0;

  function makeRenderer() {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: true });
    if (!gl) return null;

    function compile(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(shader));
      }
      return shader;
    }

    // Roll the part beyond the crease around a cylinder, then continue it
    // as a plane at the final angle to form a flap.
    const vertex = compile(gl.VERTEX_SHADER, `#version 300 es
      in vec2 a_uv;
      uniform vec2 u_scale, u_anchor, u_direction;
      uniform float u_aspect, u_reach, u_radius, u_strength;
      out vec2 v_uv;
      out vec3 v_normal;
      out float v_crease;

      void main() {
        vec2 point = vec2((a_uv.x - 0.5) * u_aspect, 0.5 - a_uv.y);
        v_crease = dot(u_anchor - point, u_direction) + u_reach;
        float curlDistance = max(v_crease, 0.0);
        float angle = min(curlDistance / u_radius, 2.91);
        float tail = curlDistance - angle * u_radius;
        float arc = u_radius * sin(angle) + tail * cos(angle);
        float lift = (u_radius * (1.0 - cos(angle)) + tail * sin(angle)) * u_strength;
        point += u_direction * (curlDistance - arc) * u_strength;
        v_uv = a_uv;
        vec3 flatNormal = vec3(0.0, 0.0, 1.0);
        vec3 bentNormal = vec3(u_direction * sin(angle), cos(angle));
        v_normal = mix(flatNormal, bentNormal, u_strength);
        gl_Position = vec4(point * u_scale, -0.62 * lift, 1.0 - 0.42 * lift);
      }
    `);
    const fragment = compile(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      in vec2 v_uv;
      in vec3 v_normal;
      in float v_crease;
      uniform sampler2D u_map;
      uniform float u_strength;
      out vec4 color;

      void main() {
        vec3 normal = normalize(v_normal);
        vec3 ink = texture(u_map, v_uv).rgb;
        if (!gl_FrontFacing) {
          normal = -normal;
          ink = mix(vec3(0.92, 0.88, 0.78), ink, 0.18);
        }
        vec3 light = normalize(vec3(-0.28, 0.42, 0.86));
        float lightLevel = clamp(0.50 + 0.50 * dot(normal, light) / light.z, 0.44, 1.06);
        float crease = 1.0 - 0.20 * u_strength * exp(-abs(v_crease) * 27.0);
        color = vec4(ink * lightLevel * crease, 1.0);
      }
    `);
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program));
    }
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    gl.useProgram(program);

    const columns = 96, rows = 38;
    const vertices = new Float32Array((columns + 1) * (rows + 1) * 2);
    const triangles = new Uint16Array(columns * rows * 6);
    let vertexOffset = 0, indexOffset = 0;
    for (let row = 0; row <= rows; row++) {
      for (let column = 0; column <= columns; column++) {
        vertices[vertexOffset++] = column / columns;
        vertices[vertexOffset++] = row / rows;
        if (row === rows || column === columns) continue;
        const a = row * (columns + 1) + column;
        const b = a + 1, c = a + columns + 1, d = c + 1;
        triangles.set([a, c, b, b, c, d], indexOffset);
        indexOffset += 6;
      }
    }

    const vertexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    const uv = gl.getAttribLocation(program, 'a_uv');
    gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(uv);
    const indexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, triangles, gl.STATIC_DRAW);

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.enable(gl.DEPTH_TEST);

    const uniforms = {};
    for (const name of ['scale', 'anchor', 'direction', 'aspect', 'reach', 'radius', 'strength', 'map']) {
      uniforms[name] = gl.getUniformLocation(program, 'u_' + name);
    }
    gl.uniform1i(uniforms.map, 0);
    gl.uniform1f(uniforms.aspect, image.naturalWidth / image.naturalHeight);

    return {
      resize(width, height, sheetHeight) {
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const pixelWidth = Math.max(1, Math.round(width * ratio));
        const pixelHeight = Math.max(1, Math.round(height * ratio));
        if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
        if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
        gl.viewport(0, 0, pixelWidth, pixelHeight);
        gl.uniform2f(uniforms.scale, 2 * sheetHeight / width, 2 * sheetHeight / height);
      },
      draw(anchor, x, y) {
        const distance = Math.hypot(x, y);
        gl.uniform2f(uniforms.anchor, anchor.x, anchor.y);
        gl.uniform2f(uniforms.direction, x / distance, y / distance);
        gl.uniform1f(uniforms.reach, distance * 0.61);
        gl.uniform1f(uniforms.radius, 0.042 + distance * 0.032);
        gl.uniform1f(uniforms.strength, Math.min(distance / 0.115, 1));
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.drawElements(gl.TRIANGLES, triangles.length, gl.UNSIGNED_SHORT, 0);
      }
    };
  }

  function showPaper() {
    canvas.hidden = true;
    stage.classList.remove('is-folding');
  }

  function resetFold() {
    cancelAnimationFrame(frame);
    frame = lastFrame = 0;
    drag = preview = fold = null;
    target = { x: 0, y: 0 };
    pull = { x: 0, y: 0 };
    showPaper();
  }

  function resize() {
    if (!renderer) return;
    const { width, height } = stage.getBoundingClientRect();
    if (!width || !height) return;
    renderer.resize(width, height, image.getBoundingClientRect().height);
    if (fold) schedule();
  }

  function updateAvailability() {
    const canLoad = !unsupported && !contextLost && !reducedMotion.matches && image.complete && image.naturalWidth;
    if (!renderer && canLoad) {
      try {
        renderer = makeRenderer();
      } catch (error) {
        renderer = null;
      }
      unsupported = !renderer;
      resize();
    }
    const available = Boolean(renderer && !contextLost && !reducedMotion.matches);
    hint.hidden = !available;
    corners.forEach(corner => { corner.hidden = !available; });
    if (!available) resetFold();
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(animate);
  }

  function animate(now) {
    frame = 0;
    if (!fold || !renderer) return;
    if (preview !== null) {
      const progress = Math.min((now - preview) / 980, 1);
      const amount = 0.56 * Math.sin(Math.PI * progress);
      target = { x: fold.inwardX * amount, y: fold.inwardY * amount };
      if (progress === 1) preview = null;
    }

    const elapsed = lastFrame ? Math.min(now - lastFrame, 40) : 16;
    lastFrame = now;
    const ease = 1 - Math.exp(-elapsed / (drag ? 32 : 88));
    pull.x += (target.x - pull.x) * ease;
    pull.y += (target.y - pull.y) * ease;
    if (Math.hypot(pull.x, pull.y) > 0.003) {
      canvas.hidden = false;
      renderer.draw(fold, pull.x, pull.y);
      stage.classList.add('is-folding');
    } else {
      showPaper();
    }

    if (preview !== null || Math.hypot(target.x - pull.x, target.y - pull.y) > 0.001) {
      schedule();
    } else {
      lastFrame = 0;
      if (!drag && !stage.classList.contains('is-folding')) fold = null;
    }
  }

  function sheetPoint(event) {
    const box = image.getBoundingClientRect();
    const halfWidth = box.width / box.height / 2;
    return {
      x: (event.clientX - box.left) / box.height - halfWidth,
      y: 0.5 - (event.clientY - box.top) / box.height,
      halfWidth
    };
  }

  function cornerFold(button) {
    const left = button.dataset.corner.endsWith('left');
    const top = button.dataset.corner.startsWith('top');
    const halfWidth = image.naturalWidth / image.naturalHeight / 2;
    return {
      x: left ? -halfWidth : halfWidth, y: top ? 0.5 : -0.5,
      inwardX: left ? Math.SQRT1_2 : -Math.SQRT1_2,
      inwardY: top ? -Math.SQRT1_2 : Math.SQRT1_2
    };
  }

  function edgeFold(point) {
    const gapX = point.halfWidth - Math.abs(point.x);
    const gapY = 0.5 - Math.abs(point.y);
    if (gapX < 0 || gapY < 0 || Math.min(gapX, gapY) > 0.16) return null;
    if (gapX < gapY) {
      const side = Math.sign(point.x);
      return { x: side * point.halfWidth, y: point.y, inwardX: -side, inwardY: 0 };
    }
    const side = Math.sign(point.y);
    return { x: point.x, y: side * 0.5, inwardX: 0, inwardY: -side };
  }

  function playCorner(button) {
    resetFold();
    fold = cornerFold(button);
    preview = performance.now();
    schedule();
  }

  stage.addEventListener('pointerdown', event => {
    if (hint.hidden || drag || !event.isPrimary || event.button !== 0) return;
    const button = event.target.closest('[data-corner]');
    // On touchscreens the corner targets own the gesture. The map between
    // them remains an ordinary scrollable part of the document.
    if (event.pointerType === 'touch' && !button) return;
    const start = sheetPoint(event);
    const heldFold = button ? cornerFold(button) : edgeFold(start);
    if (!heldFold) return;
    resetFold();
    fold = heldFold;
    drag = { id: event.pointerId, start, button, traveled: 0 };
    stage.setPointerCapture(event.pointerId);
  });

  stage.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.id) return;
    const point = sheetPoint(event);
    const dx = point.x - drag.start.x, dy = point.y - drag.start.y;
    drag.traveled = Math.max(drag.traveled, Math.hypot(dx, dy));

    // Limit the crease direction to the inward side of the selected edge.
    const { inwardX, inwardY } = fold;
    const along = Math.max(0, dx * inwardX + dy * inwardY);
    const across = Math.max(-along * 0.82, Math.min(along * 0.82, dy * inwardX - dx * inwardY));
    const magnitude = Math.hypot(along, across);
    const limit = magnitude > 0.92 ? 0.92 / magnitude : 1;
    target = { x: (along * inwardX - across * inwardY) * limit, y: (along * inwardY + across * inwardX) * limit };
    schedule();
  });

  function release(event) {
    if (!drag || event.pointerId !== drag.id) return;
    const { button, traveled } = drag;
    drag = null;
    if (event.type === 'pointerup' && button && traveled < 0.035) {
      playCorner(button);
      return;
    }
    target = { x: 0, y: 0 };
    schedule();
  }

  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    stage.addEventListener(event, release);
  }
  stage.addEventListener('click', event => {
    const button = event.target.closest('[data-corner]');
    if (event.detail === 0 && button && !hint.hidden) playCorner(button);
  });

  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    contextLost = true;
    renderer = null;
    updateAvailability();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    updateAvailability();
  });
  image.addEventListener('load', updateAvailability);
  reducedMotion.addEventListener('change', updateAvailability);
  new ResizeObserver(resize).observe(stage);
  updateAvailability();
})();
