(function () {
  'use strict';

  const banner = document.querySelector('[data-map-banner]');
  if (!banner) return;

  const stage = banner.querySelector('.map-banner__stage');
  const image = stage.querySelector('img');
  const canvas = stage.querySelector('canvas');
  const corners = Array.from(stage.querySelectorAll('[data-corner]'));
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const grips = new Map();
  const perspective = 1.32;
  const frameInterval = 1000 / 60;
  let sheet, renderer, bounds;
  let unsupported = false, contextLost = false, visible = false, introduced = false;
  let frame = 0, previousFrame = 0, accumulatedTime = 0, lastMotion = 0;
  let revealStart = null, demo = null, lastHover = null;

  function makeSheet(aspect) {
    const columns = 70;
    const rows = Math.round(columns / aspect);
    const stride = columns + 1;
    const count = stride * (rows + 1);
    const height = 1 / aspect;
    const rest = new Float32Array(count * 3);
    const positions = new Float32Array(rest.length);
    const previous = new Float32Array(rest.length);
    const normals = new Float32Array(rest.length);
    const creases = new Float32Array(count);
    const coordinates = new Float32Array(count * 2);
    const triangles = new Uint16Array(columns * rows * 6);
    let triangle = 0;

    for (let row = 0; row <= rows; row++) {
      for (let column = 0; column <= columns; column++) {
        const index = row * stride + column;
        const u = column / columns, v = row / rows;
        rest[index * 3] = u - 0.5;
        rest[index * 3 + 1] = (0.5 - v) * height;
        coordinates.set([u, v], index * 2);
        if (row === rows || column === columns) continue;
        triangles.set([index, index + stride, index + 1, index + 1, index + stride, index + stride + 1], triangle);
        triangle += 6;
      }
    }

    // Near links hold the paper together. Longer links resist bending but
    // still allow a corner to double back and form a crease.
    const links = [];
    const directions = [
      [1, 0, 0.98], [0, 1, 0.98], [1, 1, 0.77], [-1, 1, 0.77],
      [2, 0, 0.20], [0, 2, 0.20], [4, 0, 0.06], [0, 4, 0.06]
    ];
    for (let row = 0; row <= rows; row++) {
      for (let column = 0; column <= columns; column++) {
        const from = (row * stride + column) * 3;
        for (const [dx, dy, stiffness] of directions) {
          if (column + dx < 0 || column + dx > columns || row + dy > rows) continue;
          const to = from + (dy * stride + dx) * 3;
          links.push(from, to, Math.hypot(dx / columns, dy * height / rows), stiffness * 0.5);
        }
      }
    }
    const constraints = new Float32Array(links);

    function reset() {
      positions.set(rest);
      previous.set(rest);
      creases.fill(0);
    }
    reset();

    function liftAt(x, y) {
      let best = 0, closest = Infinity;
      for (let p = 0; p < positions.length; p += 3) {
        const z = positions[p + 2];
        const denominator = 1 - z / perspective;
        const dx = positions[p] / denominator - x, dy = positions[p + 1] / denominator - y;
        const distance = dx * dx + dy * dy - 0.014 * z;
        if (distance < closest) {
          closest = distance;
          best = p / 3;
        }
      }
      const column = best % stride, row = Math.floor(best / stride);
      const lift = positions[best * 3 + 2];
      const scale = 1 - lift / perspective;
      const points = [];
      for (let r = Math.max(0, row - 2); r <= Math.min(rows, row + 2); r++) {
        for (let c = Math.max(0, column - 2); c <= Math.min(columns, column + 2); c++) {
          const distance = Math.hypot(r - row, c - column);
          if (distance > 2.15) continue;
          const index = (r * stride + c) * 3;
          points.push({
            index, x: positions[index] - x * scale, y: positions[index + 1] - y * scale,
            z: positions[index + 2] - lift, weight: 0.85 - 0.20 * distance
          });
        }
      }
      return { x, y, lift, target: 0.014, startX: x, startY: y, points };
    }

    function ripple(x, y, amount, radius) {
      const radiusSquared = radius * radius;
      for (let i = 0; i < rest.length; i += 3) {
        const dx = rest[i] - x, dy = rest[i + 1] - y;
        const influence = 1 - (dx * dx + dy * dy) / radiusSquared;
        if (influence > 0) positions[i + 2] += amount * influence * influence;
      }
    }

    function step(held, quietFor) {
      const restoring = held.length ? 0.0011 : Math.min(0.037, 0.0013 + Math.max(0, quietFor - 650) * 0.000011);
      for (let i = 0; i < positions.length; i++) {
        const current = positions[i];
        const spring = i % 3 === 2 ? restoring * 1.65 : restoring;
        positions[i] += (current - previous[i]) * 0.914 + (rest[i] - current) * spring;
        previous[i] = current;
      }
      for (const grip of held) grip.lift += (grip.target - grip.lift) * 0.16;

      for (let pass = 0; pass < 7; pass++) {
        for (const grip of held) {
          const scale = 1 - grip.lift / perspective;
          for (const point of grip.points) {
            const i = point.index;
            positions[i] += (grip.x * scale + point.x - positions[i]) * point.weight;
            positions[i + 1] += (grip.y * scale + point.y - positions[i + 1]) * point.weight;
            positions[i + 2] += (grip.lift + point.z - positions[i + 2]) * point.weight;
          }
        }
        const direction = pass % 2 === 0 ? 4 : -4;
        for (let link = direction > 0 ? 0 : constraints.length - 4;
          link >= 0 && link < constraints.length; link += direction) {
          const a = constraints[link], b = constraints[link + 1];
          const x = positions[b] - positions[a], y = positions[b + 1] - positions[a + 1], z = positions[b + 2] - positions[a + 2];
          const length = Math.sqrt(x * x + y * y + z * z);
          if (length < 0.000001) continue;
          const correction = (1 - constraints[link + 2] / length) * constraints[link + 3];
          positions[a] += x * correction;
          positions[a + 1] += y * correction;
          positions[a + 2] += z * correction;
          positions[b] -= x * correction;
          positions[b + 1] -= y * correction;
          positions[b + 2] -= z * correction;
        }
      }

      let deviation = 0;
      for (let i = 0; i < positions.length; i += 3) {
        if (positions[i + 2] < 0) positions[i + 2] *= 0.22;
        deviation = Math.max(deviation, Math.abs(positions[i] - rest[i]), Math.abs(positions[i + 1] - rest[i + 1]), positions[i + 2]);
      }
      return deviation;
    }

    function updateLighting() {
      for (let row = 0; row <= rows; row++) {
        for (let column = 0; column <= columns; column++) {
          const i = (row * stride + column) * 3;
          const left = column > 0 ? i - 3 : i, right = column < columns ? i + 3 : i;
          const above = row > 0 ? i - stride * 3 : i, below = row < rows ? i + stride * 3 : i;
          const ax = positions[right] - positions[left], ay = positions[right + 1] - positions[left + 1], az = positions[right + 2] - positions[left + 2];
          const bx = positions[above] - positions[below], by = positions[above + 1] - positions[below + 1], bz = positions[above + 2] - positions[below + 2];
          const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
          const length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
          normals[i] = nx / length;
          normals[i + 1] = ny / length;
          normals[i + 2] = nz / length;
        }
      }

      for (let i = 0; i < count; i++) {
        const p = i * 3;
        const right = i % stride < columns ? p + 3 : p - 3;
        const below = i + stride < count ? p + stride * 3 : p - stride * 3;
        const horizontal = normals[p] * normals[right] + normals[p + 1] * normals[right + 1] + normals[p + 2] * normals[right + 2];
        const vertical = normals[p] * normals[below] + normals[p + 1] * normals[below + 1] + normals[p + 2] * normals[below + 2];
        const bend = Math.max(0, 0.86 - Math.min(horizontal, vertical));
        creases[i] = Math.min(1, creases[i] * 0.98 + bend * 0.13);
      }
    }

    return { height, coordinates, triangles, positions, normals, creases, reset, liftAt, ripple, step, updateLighting };
  }

  function makeRenderer(paper) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: true });
    if (!gl) return null;

    function compile(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      return shader;
    }

    const vertex = compile(gl.VERTEX_SHADER, `#version 300 es
      in vec3 a_point, a_normal;
      in vec2 a_uv;
      in float a_crease;
      uniform vec2 u_scale;
      uniform float u_perspective, u_shadow;
      out vec2 v_uv;
      out vec3 v_normal;
      out float v_crease, v_height;

      void main() {
        float z = a_point.z;
        v_uv = a_uv;
        v_normal = a_normal;
        v_crease = a_crease;
        v_height = z;
        if (u_shadow > 0.0) {
          vec2 shadow = a_point.xy + vec2(0.24, -0.37) * max(z, 0.0) * u_shadow;
          gl_Position = vec4(shadow * u_scale, 0.0, 1.0);
        } else {
          gl_Position = vec4(a_point.xy * u_scale, -z, 1.0 - z / u_perspective);
        }
      }
    `);
    const fragment = compile(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      in vec2 v_uv;
      in vec3 v_normal;
      in float v_crease, v_height;
      uniform sampler2D u_image;
      uniform float u_reveal, u_shadow;
      out vec4 color;

      float noise(vec2 point) {
        return fract(sin(dot(point, vec2(91.7, 173.3))) * 21704.61);
      }

      void main() {
        if (u_shadow > 0.0) {
          color = vec4(0.0, 0.0, 0.0, 0.10 * smoothstep(0.003, 0.065, v_height));
          return;
        }
        float grain = noise(floor(v_uv * vec2(35.0, 13.0)));
        float stagger = 0.35 * grain + 0.34 * v_uv.x;
        float revealed = smoothstep(0.0, 0.31, u_reveal - stagger);
        vec3 printColor = texture(u_image, v_uv, (1.0 - revealed) * 2.75).rgb;
        vec3 pigment = mix(vec3(0.024, 0.029, 0.037), printColor, revealed);
        vec3 normal = normalize(v_normal);
        if (!gl_FrontFacing) {
          normal = -normal;
          pigment = mix(vec3(0.22, 0.24, 0.25), pigment, 0.20);
        }
        vec3 light = normalize(vec3(-0.30, 0.42, 0.86));
        float slope = dot(normal, light) / light.z;
        float shade = clamp(0.49 + 0.51 * slope, 0.35, 1.09);
        float gleam = 0.075 * max(0.0, 1.0 - normal.z) * smoothstep(0.12, 0.8, slope);
        color = vec4(pigment * shade * (1.0 - 0.13 * v_crease) + gleam, 1.0);
      }
    `);
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    gl.useProgram(program);

    function attribute(name, size, data, usage) {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, usage);
      const location = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
      return buffer;
    }
    const positionBuffer = attribute('a_point', 3, paper.positions, gl.DYNAMIC_DRAW);
    const normalBuffer = attribute('a_normal', 3, paper.normals, gl.DYNAMIC_DRAW);
    const creaseBuffer = attribute('a_crease', 1, paper.creases, gl.DYNAMIC_DRAW);
    attribute('a_uv', 2, paper.coordinates, gl.STATIC_DRAW);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, paper.triangles, gl.STATIC_DRAW);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthFunc(gl.LEQUAL);

    const uniforms = {};
    for (const name of ['scale', 'perspective', 'shadow', 'reveal', 'image']) {
      uniforms[name] = gl.getUniformLocation(program, 'u_' + name);
    }
    gl.uniform1i(uniforms.image, 0);
    gl.uniform1f(uniforms.perspective, perspective);

    function upload(buffer, values) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, values);
    }

    return {
      resize(width, height, sheetWidth) {
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const pixelWidth = Math.max(1, Math.round(width * ratio));
        const pixelHeight = Math.max(1, Math.round(height * ratio));
        if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
        if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(uniforms.scale, 2 * sheetWidth / width, 2 * sheetWidth / height);
      },
      draw(reveal) {
        paper.updateLighting();
        upload(positionBuffer, paper.positions);
        upload(normalBuffer, paper.normals);
        upload(creaseBuffer, paper.creases);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.uniform1f(uniforms.reveal, reveal);

        gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        for (const offset of [0.72, 1.0, 1.28]) {
          gl.uniform1f(uniforms.shadow, offset);
          gl.drawElements(gl.TRIANGLES, paper.triangles.length, gl.UNSIGNED_SHORT, 0);
        }
        gl.disable(gl.BLEND);
        gl.enable(gl.DEPTH_TEST);
        gl.uniform1f(uniforms.shadow, 0);
        gl.drawElements(gl.TRIANGLES, paper.triangles.length, gl.UNSIGNED_SHORT, 0);
      }
    };
  }

  function showStatic() {
    canvas.hidden = true;
    stage.classList.remove('is-folding');
  }

  function pause() {
    cancelAnimationFrame(frame);
    frame = previousFrame = accumulatedTime = 0;
  }

  function reset() {
    pause();
    grips.clear();
    demo = revealStart = lastHover = null;
    stage.classList.remove('is-grabbing');
    if (sheet) sheet.reset();
    showStatic();
  }

  function schedule() {
    if (!frame && renderer && visible && !motion.matches) frame = requestAnimationFrame(animate);
  }

  function resize() {
    if (!renderer) return;
    const view = canvas.getBoundingClientRect();
    const width = image.getBoundingClientRect().width;
    if (!width || !view.width || !view.height) return;
    bounds = { x: view.width / width / 2, y: view.height / width / 2 };
    renderer.resize(view.width, view.height, width);
    if (!canvas.hidden) schedule();
  }

  function intro() {
    if (!renderer || !visible || introduced || motion.matches) return;
    introduced = true;
    revealStart = performance.now();
    lastMotion = revealStart;
    sheet.ripple(-0.31, 0.10, 0.012, 0.19);
    sheet.ripple(0.35, -0.09, 0.009, 0.15);
    schedule();
  }

  function startDemo(x, y, now) {
    if (grips.size) return;
    revealStart = null;
    demo = { grip: sheet.liftAt(x, y), time: now };
    schedule();
  }

  function animate(now) {
    frame = 0;
    if (motion.matches) {
      updateAvailability();
      return;
    }
    let reveal = 1;
    if (revealStart !== null) {
      reveal = Math.max(0, Math.min((now - revealStart) / 3200, 1));
      if (reveal === 1) startDemo(0.5, -sheet.height / 2, now);
    }
    if (demo) {
      const progress = Math.min(Math.max((now - demo.time) / 1100, 0), 1);
      const swing = progress * progress * (3 - 2 * progress);
      const { grip } = demo;
      grip.x = grip.startX - Math.sign(grip.startX) * 0.104 * swing;
      grip.y = grip.startY - Math.sign(grip.startY) * 0.057 * swing;
      grip.target = 0.067;
      if (progress === 1) {
        demo = null;
        lastMotion = now;
      }
    }

    const held = Array.from(grips.values());
    if (demo) held.push(demo.grip);
    const quietFor = held.length ? 0 : Math.max(0, now - lastMotion);
    accumulatedTime += previousFrame ? Math.min(now - previousFrame, 48) : frameInterval;
    previousFrame = now;
    let deviation = Infinity;
    while (accumulatedTime >= frameInterval) {
      deviation = sheet.step(held, quietFor);
      accumulatedTime -= frameInterval;
    }
    const active = revealStart !== null || held.length || quietFor < 430 || (deviation > 0.0013 && quietFor < 5100);
    if (!active) {
      sheet.reset();
      showStatic();
      previousFrame = accumulatedTime = 0;
      return;
    }
    canvas.hidden = false;
    stage.classList.add('is-folding');
    renderer.draw(reveal);
    schedule();
  }

  function updateAvailability() {
    const canLoad = !unsupported && !contextLost && !motion.matches && image.complete && image.naturalWidth;
    if (!renderer && canLoad) {
      try {
        sheet = makeSheet(image.naturalWidth / image.naturalHeight);
        renderer = makeRenderer(sheet);
      } catch (error) {
        renderer = null;
      }
      unsupported = !renderer;
      resize();
    }
    const available = Boolean(renderer && !contextLost && !motion.matches);
    stage.classList.toggle('is-interactive', available);
    corners.forEach(corner => { corner.hidden = !available; });
    if (available) intro();
    else reset();
  }

  function pointAt(event) {
    const rect = image.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) / rect.width - 0.5,
      y: (rect.top + rect.height / 2 - event.clientY) / rect.width
    };
  }

  function onSheet(point) {
    return Math.abs(point.x) <= 0.5 && Math.abs(point.y) <= sheet.height / 2;
  }

  stage.addEventListener('pointerdown', event => {
    if (!stage.classList.contains('is-interactive') || event.button !== 0 || !bounds) return;
    const point = pointAt(event);
    if (!onSheet(point)) return;
    revealStart = demo = lastHover = null;
    grips.set(event.pointerId, sheet.liftAt(point.x, point.y));
    stage.setPointerCapture(event.pointerId);
    stage.classList.add('is-grabbing');
    lastMotion = performance.now();
    schedule();
  });

  stage.addEventListener('pointermove', event => {
    if (!stage.classList.contains('is-interactive') || !bounds) return;
    const point = pointAt(event);
    const grip = grips.get(event.pointerId);
    if (grip) {
      grip.x = Math.max(-bounds.x, Math.min(bounds.x, point.x));
      grip.y = Math.max(-bounds.y, Math.min(bounds.y, point.y));
      grip.target = Math.min(0.115, 0.014 + Math.hypot(grip.x - grip.startX, grip.y - grip.startY) * 0.47);
      lastMotion = performance.now();
      schedule();
      return;
    }
    if (event.pointerType !== 'mouse' || grips.size || demo || revealStart !== null || !onSheet(point)) return;
    if (lastHover) {
      const speed = Math.min(0.025, Math.hypot(point.x - lastHover.x, point.y - lastHover.y));
      if (speed > 0.0012) {
        sheet.ripple(point.x, point.y, speed * 0.15, 0.058);
        lastMotion = performance.now() - 950;
        schedule();
      }
    }
    lastHover = point;
  });

  function release(event) {
    if (!grips.delete(event.pointerId)) return;
    stage.classList.toggle('is-grabbing', Boolean(grips.size));
    lastMotion = performance.now();
    schedule();
  }

  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(event, release);
  stage.addEventListener('pointerleave', () => { lastHover = null; });
  stage.addEventListener('click', event => {
    const button = event.target.closest('[data-corner]');
    if (event.detail !== 0 || !button || !stage.classList.contains('is-interactive')) return;
    const x = button.dataset.corner.endsWith('left') ? -0.5 : 0.5;
    const y = (button.dataset.corner.startsWith('top') ? 1 : -1) * sheet.height / 2;
    startDemo(x, y, performance.now());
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
  motion.addEventListener('change', updateAvailability);
  new ResizeObserver(resize).observe(stage);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) {
      intro();
      if (!canvas.hidden) schedule();
    } else {
      pause();
    }
  }).observe(stage);
  updateAvailability();
})();
