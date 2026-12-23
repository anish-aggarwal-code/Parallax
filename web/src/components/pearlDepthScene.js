import * as THREE from 'three'

const GLSL_VORONOI_CAUSTICS = /* glsl */ `
  float voronoiCaustic(vec2 p, float t) {
    vec2 n = floor(p);
    vec2 f = fract(p);
    float minDist = 8.0;
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(float(i), float(j));
        vec2 cell = n + g;
        vec2 rnd = vec2(
          fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453123),
          fract(sin(dot(cell, vec2(269.5, 183.3))) * 43758.5453123)
        );
        rnd = 0.5 + 0.42 * sin(t + 6.2831853 * rnd);
        vec2 diff = g + rnd - f;
        minDist = min(minDist, dot(diff, diff));
      }
    }
    return smoothstep(0.26, 0.94, sqrt(max(minDist, 0.0)));
  }

  float layeredCaustic(vec2 uv, float t) {
    float c1 = voronoiCaustic(uv * 3.8 + vec2(t * 0.14, -t * 0.09), t * 0.85);
    float c2 = voronoiCaustic(uv * 5.6 - vec2(t * 0.11, t * 0.15), t * 0.65 + 2.1);
    return clamp(pow(c1 * 0.56 + c2 * 0.54, 1.5), 0.0, 1.0);
  }

  float softNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453);
    float b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5453);
    float c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
    float d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
`

/**
 * Deep abyssal midnight ocean background (#021022 -> #05223d -> #1ca7d4 top-right 30%),
 * focused Voronoi water-surface caustics in top-right corner, 5 crisp volumetric god rays,
 * 2 subtle distant dark-navy fish schools, and 75 soft-edged glowing underwater dust motes.
 */
export function createUnderwaterBackdropSystem() {
  const group = new THREE.Group()
  const sharedTime = { value: 0 }
  const sharedPointer = { value: new THREE.Vector2(0, 0) }

  // 1. Deep midnight ocean background plane
  const bgMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: sharedTime,
      uMouse: sharedPointer,
    },
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec2 uMouse;
      varying vec2 vUv;

      void main() {
        vec3 abyssNavy    = vec3(0.008, 0.063, 0.133); // #021022
        vec3 midRightNavy = vec3(0.020, 0.133, 0.239); // #05223d
        vec3 aquaSunlit   = vec3(0.110, 0.655, 0.831); // #1ca7d4

        // Keep entire left half & bottom edge deep abyssal #021022
        float midMask = smoothstep(0.38, 0.90, vUv.x) * smoothstep(0.16, 0.80, vUv.y);
        vec3 col = mix(abyssNavy, midRightNavy, midMask * 0.90);

        // Concentrate sunlit aqua-cyan strictly in top-right ~30% corner
        vec2 sunOrigin = vec2(0.95 + uMouse.x * 0.02, 0.97 + uMouse.y * 0.015);
        float d = length((vUv - sunOrigin) * vec2(1.45, 1.95));
        float cornerGlow = exp(-d * 3.1) * smoothstep(0.54, 0.92, vUv.x) * smoothstep(0.56, 0.94, vUv.y);
        float breathe = 0.95 + 0.05 * sin(uTime * 0.55);

        col = mix(col, aquaSunlit, clamp(cornerGlow * 0.92 * breathe, 0.0, 0.92));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
  const bgPlane = new THREE.Mesh(new THREE.PlaneGeometry(80, 48), bgMat)
  bgPlane.position.set(0, 0, -18)
  bgPlane.renderOrder = -20
  group.add(bgPlane)

  // 2. Sharp Voronoi water-surface caustics concentrated in top-right 30% corner
  const surfaceMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: sharedTime,
      uMouse: sharedPointer,
    },
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec2 uMouse;
      varying vec2 vUv;
      ${GLSL_VORONOI_CAUSTICS}

      void main() {
        float t = uTime * 0.5;
        vec2 cUv = vUv * vec2(3.4, 2.0) + uMouse * 0.04;
        float caustic = pow(layeredCaustic(cUv, t), 1.85);

        float edgeFade = smoothstep(0.18, 0.52, vUv.x) * smoothstep(1.0, 0.86, vUv.x)
                       * smoothstep(0.20, 0.58, vUv.y) * smoothstep(1.0, 0.82, vUv.y);
        float cornerFocus = smoothstep(0.32, 0.94, vUv.x * 0.62 + vUv.y * 0.55);

        vec3 col = mix(vec3(0.09, 0.56, 0.78), vec3(0.45, 0.90, 1.0), caustic);
        float alpha = caustic * edgeFade * cornerFocus * 0.52;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  })
  const waterSurface = new THREE.Mesh(new THREE.PlaneGeometry(10.6, 5.2), surfaceMat)
  waterSurface.position.set(5.55, 3.85, -8.2)
  waterSurface.rotation.set(1.08, -0.14, 0.14)
  waterSurface.renderOrder = -12
  group.add(waterSurface)

  // 3. 5 crisp volumetric god-ray light beams slanting down from top-right, avoiding dome apex pooling
  const rayConfigs = [
    { pos: [2.7, 2.35, -1.6], rotZ: 0.50, width: 1.35, height: 10.4, seed: 0.3, strength: 0.12 },
    { pos: [3.8, 2.6, -0.7], rotZ: 0.46, width: 1.85, height: 11.0, seed: 1.9, strength: 0.18 },
    { pos: [4.9, 2.7, 0.3], rotZ: 0.42, width: 1.75, height: 10.8, seed: 3.4, strength: 0.19 },
    { pos: [6.0, 2.45, 1.0], rotZ: 0.39, width: 1.50, height: 10.2, seed: 4.8, strength: 0.16 },
    { pos: [1.6, 2.15, -2.2], rotZ: 0.54, width: 1.15, height: 9.6, seed: 6.1, strength: 0.08 },
  ]

  const godRayMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: sharedTime,
      uMouse: sharedPointer,
    },
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute float aSeed;
      attribute float aStrength;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying float vSeed;
      varying float vStrength;
      void main() {
        vUv = uv;
        vSeed = aSeed;
        vStrength = aStrength;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec2 uMouse;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying float vSeed;
      varying float vStrength;
      ${GLSL_VORONOI_CAUSTICS}

      void main() {
        float beamProfile = exp(-pow((vUv.x - 0.5) * 3.6, 2.0));
        float verticalFade = smoothstep(0.24, 0.68, vUv.y) * smoothstep(1.0, 0.84, vUv.y);
        // Fade completely to zero before reaching the left UI column
        float leftClearance = smoothstep(-0.8, 2.1, vWorldPos.x);
        float n = softNoise(vec2(vUv.x * 5.5 - uTime * 0.22 + vSeed, vUv.y * 2.5 + uTime * 0.12));
        float breathe = 0.78 + 0.22 * sin(uTime * 0.65 + vSeed + uMouse.x * 0.8);

        float alpha = beamProfile * verticalFade * leftClearance * (0.58 + 0.42 * n) * breathe * vStrength;
        vec3 rayColor = mix(vec3(0.11, 0.56, 0.76), vec3(0.45, 0.88, 0.98), vUv.y * 0.75 + beamProfile * 0.25);
        gl_FragColor = vec4(rayColor, alpha);
      }
    `,
  })

  rayConfigs.forEach((cfg) => {
    const geo = new THREE.PlaneGeometry(cfg.width, cfg.height, 1, 1)
    const count = geo.attributes.position.count
    geo.setAttribute('aSeed', new THREE.BufferAttribute(new Float32Array(count).fill(cfg.seed), 1))
    geo.setAttribute(
      'aStrength',
      new THREE.BufferAttribute(new Float32Array(count).fill(cfg.strength), 1)
    )
    const mesh = new THREE.Mesh(geo, godRayMat)
    mesh.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2])
    mesh.rotation.z = cfg.rotZ
    mesh.renderOrder = 10
    group.add(mesh)
  })

  // 4. 2 subtle distant dark-navy swimming fish schools outside the dome (upper-left & upper-right)
  const fishShape = new THREE.Shape()
  fishShape.moveTo(0.12, 0.0)
  fishShape.quadraticCurveTo(0.02, 0.038, -0.08, 0.012)
  fishShape.lineTo(-0.14, 0.036)
  fishShape.lineTo(-0.11, 0.0)
  fishShape.lineTo(-0.14, -0.036)
  fishShape.lineTo(-0.08, -0.012)
  fishShape.quadraticCurveTo(0.02, -0.038, 0.12, 0.0)
  const fishGeo = new THREE.ShapeGeometry(fishShape)

  const fishMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: sharedTime,
    },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      void main() {
        vec3 pos = position;
        // Gentle tail swim undulation
        float tailMask = smoothstep(0.04, -0.14, pos.x);
        pos.y += sin(uTime * 3.4 + pos.x * 16.0) * 0.01 * tailMask;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      void main() {
        gl_FragColor = vec4(0.008, 0.045, 0.105, 0.56);
      }
    `,
  })

  const schools = [
    {
      baseX: -1.15,
      baseY: 2.55,
      z: -6.0,
      dir: 1,
      speed: 0.055,
      span: 2.2,
      members: [
        [0.0, 0.0, 0.85],
        [-0.26, 0.11, 0.72],
        [-0.31, -0.10, 0.78],
        [-0.55, 0.04, 0.68],
        [-0.62, 0.19, 0.6],
        [-0.80, -0.06, 0.65],
      ],
    },
    {
      baseX: 5.55,
      baseY: 1.75,
      z: -5.4,
      dir: -1,
      speed: 0.048,
      span: 2.4,
      members: [
        [0.0, 0.0, 0.92],
        [0.25, 0.12, 0.78],
        [0.30, -0.09, 0.82],
        [0.54, 0.05, 0.72],
        [0.64, -0.16, 0.66],
        [0.82, 0.11, 0.62],
      ],
    },
  ]

  const schoolGroups = schools.map((cfg) => {
    const sGroup = new THREE.Group()
    sGroup.position.set(cfg.baseX, cfg.baseY, cfg.z)
    cfg.members.forEach(([ox, oy, sc]) => {
      const fish = new THREE.Mesh(fishGeo, fishMat)
      fish.position.set(ox, oy, 0)
      fish.scale.set(sc * cfg.dir, sc, 1)
      fish.renderOrder = -9
      sGroup.add(fish)
    })
    group.add(sGroup)
    return { sGroup, cfg }
  })

  // 4. 75 subtle, soft-edged glowing underwater dust motes (no hard rings or bubbles)
  const moteCount = 75
  const positions = new Float32Array(moteCount * 3)
  const phases = new Float32Array(moteCount)
  const speeds = new Float32Array(moteCount)
  const sizes = new Float32Array(moteCount)

  for (let i = 0; i < moteCount; i += 1) {
    positions[i * 3 + 0] = -3.8 + Math.random() * 11.6
    positions[i * 3 + 1] = -4.2 + Math.random() * 8.4
    positions[i * 3 + 2] = -4.0 + Math.random() * 7.0
    phases[i] = Math.random() * Math.PI * 2
    speeds[i] = 0.08 + Math.random() * 0.16
    sizes[i] = 7.0 + Math.random() * 10.0
  }

  const moteGeo = new THREE.BufferGeometry()
  moteGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  moteGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))
  moteGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1))
  moteGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))

  const moteUniforms = {
    uTime: sharedTime,
    uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    uMouse: sharedPointer,
  }

  const moteMat = new THREE.ShaderMaterial({
    uniforms: moteUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPixelRatio;
      uniform vec2 uMouse;
      attribute float aPhase;
      attribute float aSpeed;
      attribute float aSize;
      varying float vAlpha;

      void main() {
        vec3 pos = position;
        float span = 8.4;
        pos.y = mod(pos.y + 4.2 + uTime * aSpeed, span) - 4.2;
        pos.x += sin(uTime * 0.35 + aPhase) * 0.25 + uMouse.x * 0.18;
        pos.z += cos(uTime * 0.28 + aPhase * 1.4) * 0.20;

        float fadeV = smoothstep(-4.2, -2.5, pos.y) * smoothstep(4.2, 2.5, pos.y);
        float pulse = 0.6 + 0.4 * sin(uTime * 1.1 + aPhase);
        vAlpha = fadeV * pulse;

        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        gl_PointSize = aSize * uPixelRatio * (10.0 / max(-mv.z, 2.0));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;

      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        float soft = exp(-d * d * 4.8);
        vec3 moteCol = vec3(0.28, 0.72, 0.85);
        gl_FragColor = vec4(moteCol, soft * vAlpha * 0.42);
      }
    `,
  })

  const motes = new THREE.Points(moteGeo, moteMat)
  motes.renderOrder = 15
  group.add(motes)

  return {
    group,
    update(elapsed, pointer, pixelRatio) {
      sharedTime.value = elapsed
      sharedPointer.value.copy(pointer)
      moteUniforms.uPixelRatio.value = pixelRatio

      schoolGroups.forEach(({ sGroup, cfg }, idx) => {
        const offset = ((elapsed * cfg.speed) % cfg.span) - cfg.span * 0.5
        sGroup.position.x = cfg.baseX + offset * cfg.dir
        sGroup.position.y = cfg.baseY + Math.sin(elapsed * 0.45 + idx * 1.9) * 0.08
      })
    },
  }
}

/**
 * Create the 2.5D depth-parallax city plane + soft ambient-occlusion shadow ellipse
 * directly beneath the circular stone base.
 */
export function createDepthParallaxCity({ onLoaded } = {}) {
  const group = new THREE.Group()

  const cityAspect = 2556 / 1600
  const planeWidth = 9.0
  const planeHeight = planeWidth / cityAspect

  // Soft dark ambient-occlusion shadow ellipse beneath the circular stone base
  const aoMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float shadow = exp(-r * r * 2.15) * smoothstep(1.0, 0.34, r);
        gl_FragColor = vec4(0.008, 0.063, 0.133, shadow * 0.90);
      }
    `,
  })
  const aoShadow = new THREE.Mesh(new THREE.PlaneGeometry(7.6, 2.95), aoMat)
  aoShadow.position.set(0.24, -1.78, -0.06)
  aoShadow.renderOrder = -2
  group.add(aoShadow)

  const texLoader = new THREE.TextureLoader()
  let readyCount = 0
  const markReady = () => {
    readyCount += 1
    if (readyCount === 2 && typeof onLoaded === 'function') {
      onLoaded()
    }
  }

  const cityTex = texLoader.load('/assets/pearl-city.png', markReady)
  cityTex.colorSpace = THREE.SRGBColorSpace
  cityTex.minFilter = THREE.LinearMipmapLinearFilter
  cityTex.magFilter = THREE.LinearFilter
  cityTex.wrapS = THREE.ClampToEdgeWrapping
  cityTex.wrapT = THREE.ClampToEdgeWrapping

  const depthTex = texLoader.load('/assets/pearl-depth.png', markReady)
  depthTex.colorSpace = THREE.NoColorSpace
  depthTex.minFilter = THREE.LinearFilter
  depthTex.magFilter = THREE.LinearFilter
  depthTex.wrapS = THREE.ClampToEdgeWrapping
  depthTex.wrapT = THREE.ClampToEdgeWrapping

  const uniforms = {
    uCityMap: { value: cityTex },
    uDepthMap: { value: depthTex },
    uOffset: { value: new THREE.Vector2(0, 0) },
    uTime: { value: 0 },
    uMouse: { value: new THREE.Vector2(0, 0) },
  }

  const cityMat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: true,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uCityMap;
      uniform sampler2D uDepthMap;
      uniform vec2 uOffset;
      uniform float uTime;
      uniform vec2 uMouse;
      varying vec2 vUv;
      ${GLSL_VORONOI_CAUSTICS}

      void main() {
        float depth = texture2D(uDepthMap, vUv).r;

        // Clamp displacement strictly <= 0.022 and guard boundaries cleanly
        vec2 safeOffset = uOffset;
        float offsetLen = length(safeOffset);
        if (offsetLen > 0.022) {
          safeOffset = safeOffset * (0.022 / offsetLen);
        }

        vec2 displacedUv = vUv + safeOffset * (depth - 0.45);
        float edgeAlpha = smoothstep(0.0, 0.01, displacedUv.x)
                        * smoothstep(1.0, 0.99, displacedUv.x)
                        * smoothstep(0.0, 0.01, displacedUv.y)
                        * smoothstep(1.0, 0.99, displacedUv.y);

        vec2 clampedUv = clamp(displacedUv, vec2(0.001), vec2(0.999));
        vec4 citySample = texture2D(uCityMap, clampedUv);
        float alpha = citySample.a * edgeAlpha;

        if (alpha < 0.02) discard;

        // uCityMap uses SRGBColorSpace -> citySample.rgb is linear; recover sRGB for exact color key masks
        vec3 cityLinear = citySample.rgb;
        vec3 srgb = pow(max(cityLinear, vec3(0.0)), vec3(1.0 / 2.2));
        float lum = dot(srgb, vec3(0.2126, 0.7152, 0.0722));

        // 1. Warm amber lanterns, cafe entrance & tiny courtyard lamps ONLY (HDR > 1.05)
        float warmMask = smoothstep(0.76, 0.83, srgb.r)
                       * smoothstep(0.46, 0.53, srgb.g)
                       * (1.0 - smoothstep(0.47, 0.54, srgb.b))
                       * smoothstep(0.52, 0.66, lum);

        // Surface slope estimate from depth map for subtle top-right underwater shadow contrast
        float dR = texture2D(uDepthMap, clamp(clampedUv + vec2(0.003, 0.0), 0.0, 1.0)).r;
        float dU = texture2D(uDepthMap, clamp(clampedUv + vec2(0.0, 0.003), 0.0, 1.0)).r;
        vec3 approxNormal = normalize(vec3((depth - dR) * 32.0, (depth - dU) * 32.0, 1.0));
        vec3 lightDir = normalize(vec3(0.62 + uMouse.x * 0.15, 0.68 + uMouse.y * 0.12, 0.42));
        float topRightSunlit = clamp(dot(approxNormal, lightDir), 0.0, 1.0);
        float upperZone = smoothstep(0.18, 0.88, clampedUv.x * 0.45 + clampedUv.y * 0.55);

        float caustic = layeredCaustic(clampedUv * vec2(3.6, 2.5), uTime * 0.5);

        // Underwater twilight color grading (green Radianite crates stay untouched < 1.05)
        vec3 baseColor = pow(max(cityLinear, vec3(0.0)), vec3(1.18));
        float darkShadowMask = 1.0 - smoothstep(0.04, 0.42, dot(baseColor, vec3(0.2126, 0.7152, 0.0722)));
        baseColor = mix(baseColor, vec3(0.04, 0.12, 0.22), darkShadowMask * 0.46);
        baseColor = mix(baseColor, baseColor * vec3(0.84, 0.95, 1.06), 0.32);

        // Subtle cyan caustic shimmer on upper-right surfaces
        baseColor += vec3(0.04, 0.18, 0.26) * caustic * topRightSunlit * upperZone * 0.38;

        // Soft dark bottom-rim contact vignette blending stone base into #021022 ocean floor
        float bottomRimBlend = 1.0 - smoothstep(0.11, 0.26, clampedUv.y);
        baseColor = mix(baseColor, vec3(0.008, 0.063, 0.133), bottomRimBlend * 0.54);
        baseColor = min(baseColor, vec3(0.92));

        // Subtle, tight warm amber-gold glow on lanterns & cafe doorway only
        float flicker = 0.90 + 0.16 * sin(uTime * 5.0 + clampedUv.x * 30.0);
        vec3 warmHdr = baseColor * 1.08 + vec3(1.55, 0.78, 0.16) * flicker;

        vec3 finalRgb = mix(baseColor, warmHdr, warmMask);
        gl_FragColor = vec4(finalRgb, alpha);
      }
    `,
  })

  const cityPlane = new THREE.Mesh(new THREE.PlaneGeometry(planeWidth, planeHeight), cityMat)
  cityPlane.position.set(0, 0, 0)
  cityPlane.renderOrder = 0
  group.add(cityPlane)

  return {
    group,
    update(elapsed, pointer, swayOffset) {
      uniforms.uTime.value = elapsed
      uniforms.uMouse.value.copy(pointer)
      uniforms.uOffset.value.copy(swayOffset)
    },
  }
}

/**
 * Single clean stereographic hexagonal glass dome hemisphere:
 * - Centered on the exact X center of the circular city island (+0.225), radius ~1.04x city perimeter
 * - Clipped cleanly at baseRimY in fragment shader with smooth bottom fade
 * - Unbroken stereographic 2D hex SDF lines with fwidth anti-aliasing (0.20 at rim -> 0.05 at center)
 * - Crystal-clear center (0.0 milky fill), crisp thin Fresnel rim (#4fc3f7) + upper-right glint (#c2f4ff)
 */
export function createStationaryGeodesicDome() {
  const domeGroup = new THREE.Group()
  const radius = 3.34
  const baseRimY = 0.02

  domeGroup.position.set(0.225, -0.60, 0.04)
  domeGroup.rotation.x = 0.42

  const uniforms = {
    uRadius: { value: radius },
    uBaseRimY: { value: baseRimY },
    uLightDir: { value: new THREE.Vector3(0.62, 0.68, 0.38).normalize() },
  }

  const glassGeo = new THREE.SphereGeometry(radius, 64, 48)
  const glassMat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    vertexShader: /* glsl */ `
      varying vec3 vViewPos;
      varying vec3 vViewNormal;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = mvPos.xyz;
        vViewNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uRadius;
      uniform float uBaseRimY;
      uniform vec3 uLightDir;
      varying vec3 vViewPos;
      varying vec3 vViewNormal;
      varying vec3 vLocalPos;

      float hexDist(vec2 p) {
        p = abs(p);
        float c = dot(p, normalize(vec2(1.0, 1.7320508)));
        return max(c, p.x);
      }

      float hexEdgeDist(vec2 uv) {
        vec2 r = vec2(1.0, 1.7320508);
        vec2 h = r * 0.5;
        vec2 a = mod(uv, r) - h;
        vec2 b = mod(uv - h, r) - h;
        vec2 gv = dot(a, a) < dot(b, b) ? a : b;
        return 0.5 - hexDist(gv);
      }

      void main() {
        if (vLocalPos.y < uBaseRimY) discard;

        float bottomFade = smoothstep(uBaseRimY, uBaseRimY + 0.14, vLocalPos.y);

        // Softly clear the lower-front gate area so no rim band crosses the front stone wall
        float frontGateMask = smoothstep(0.32 * uRadius, 0.70 * uRadius, vLocalPos.z)
                            * (1.0 - smoothstep(0.04 * uRadius, 0.40 * uRadius, vLocalPos.y))
                            * (1.0 - smoothstep(0.20 * uRadius, 0.60 * uRadius, abs(vLocalPos.x)));
        float frontGateFade = 1.0 - frontGateMask;

        vec3 N = normalize(vViewNormal);
        vec3 V = normalize(-vViewPos);
        vec3 L = normalize((viewMatrix * vec4(uLightDir, 0.0)).xyz);

        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        float rimCoord = 1.0 - ndotv;

        // Sharp thin Fresnel rim (#4fc3f7) + bright cyan-white upper-right edge glint (#c2f4ff)
        float fresnelRim = pow(rimCoord, 4.2);
        float outerEdgeGlint = smoothstep(0.88, 0.992, rimCoord);
        float lightFacing = smoothstep(-0.20, 0.85, dot(N, L));
        float glintMask = 0.18 + 0.82 * lightFacing;

        // Unbroken stereographic hexagonal grid with fwidth anti-aliasing
        vec3 p = normalize(vLocalPos);
        vec2 hexUv = (p.xz / (0.72 + max(p.y, -0.3))) * 4.2;
        float d = hexEdgeDist(hexUv);
        float fw = max(fwidth(d), 0.002);
        float hexLine = 1.0 - smoothstep(0.018 - fw, 0.018 + fw, d);
        float hexOpacity = mix(0.20, 0.05, smoothstep(0.08, 0.82, ndotv));

        vec3 colFresnel = vec3(0.310, 0.765, 0.969); // #4fc3f7
        vec3 colGlint   = vec3(0.761, 0.957, 1.000); // #c2f4ff
        vec3 colHex     = vec3(0.384, 0.800, 0.969);

        vec3 additiveColor = (
          colFresnel * (fresnelRim * 0.62)
          + colGlint * (outerEdgeGlint * 0.52 * glintMask)
          + colHex * (hexLine * hexOpacity)
        ) * bottomFade * frontGateFade;

        gl_FragColor = vec4(min(additiveColor, vec3(0.95)), 1.0);
      }
    `,
  })

  const glassMesh = new THREE.Mesh(glassGeo, glassMat)
  glassMesh.renderOrder = 5
  domeGroup.add(glassMesh)

  return {
    domeGroup,
    update(_elapsed, lightDir) {
      uniforms.uLightDir.value.copy(lightDir)
    },
  }
}

/**
 * Recursively dispose geometries, materials, and textures inside a Three.js scene tree.
 */
export function disposeSceneResources(root) {
  if (!root) return
  const geometries = new Set()
  const materials = new Set()
  const textures = new Set()

  root.traverse((obj) => {
    if (obj.geometry) geometries.add(obj.geometry)
    const objMats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : []
    objMats.forEach((mat) => {
      if (!mat) return
      materials.add(mat)
      if (mat.uniforms) {
        Object.values(mat.uniforms).forEach((u) => {
          if (u && u.value && typeof u.value.dispose === 'function') {
            textures.add(u.value)
          }
        })
      }
    })
  })

  textures.forEach((tex) => tex.dispose())
  geometries.forEach((geo) => geo.dispose())
  materials.forEach((mat) => mat.dispose())
}
