import * as THREE from 'three'

const GLSL_LIGHT_FIELD = /* glsl */ `
  vec3 srgbToLinear(vec3 c) {
    return pow(max(c, vec3(0.0)), vec3(2.2));
  }

  float hash12(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float waveField(float angle, float t) {
    float lowNoise = valueNoise(vec2(angle * 2.7 + t * 0.07, 1.4 + cos(angle * 2.1)));
    float midNoise = valueNoise(vec2(angle * 6.3 - t * 0.11, 3.2 + sin(angle * 4.7)));
    float lowWave = sin(angle * 8.4 + t * 0.22 + (lowNoise - 0.5) * 2.1);
    float midWave = sin(angle * 17.8 - t * 0.31 + (midNoise - 0.5) * 2.6);
    float fineWave = sin(angle * 31.2 + t * 0.18 + lowWave * 0.82);
    return clamp(0.5 + lowWave * 0.21 + midWave * 0.14 + fineWave * 0.07 + (lowNoise - 0.5) * 0.16, 0.0, 1.0);
  }

  float lightAngle(vec2 uv, vec2 resolution, vec2 lightSrc) {
    vec2 delta = (uv - lightSrc) * vec2(resolution.x / max(resolution.y, 1.0), 1.0);
    return atan(delta.y, delta.x);
  }

  float gaussian(float value, float width) {
    float scaled = value / width;
    return exp(-0.5 * scaled * scaled);
  }

  float rayShaftPattern(float angle, float t) {
    float waveA = sin(angle * 23.0 + t * 0.17);
    float waveB = sin(angle * 37.0 - t * 0.22 + waveA * 0.24);
    float waveC = sin(angle * 53.0 + t * 0.27 + waveB * 0.18);
    float combined = waveA * 0.46 + waveB * 0.34 + waveC * 0.20;
    return smoothstep(-0.72, 0.72, combined * 1.18);
  }

  float rayIntensityAtThisAngle(vec2 uv, vec2 resolution, vec2 lightSrc, float t) {
    vec2 aspect = vec2(resolution.x / max(resolution.y, 1.0), 1.0);
    vec2 delta = (uv - lightSrc) * aspect;
    float angle = lightAngle(uv, resolution, lightSrc);
    float baseAngle = -2.44346;
    float angleOffset = atan(sin(angle - baseAngle), cos(angle - baseAngle));
    float wave = waveField(angle, t);
    float drift = (wave - 0.5) * 0.035 + sin(t * 0.16 + angle * 1.4) * 0.014;
    float fan = gaussian(angleOffset - drift, 0.36);
    float shafts = mix(0.28, 1.0, rayShaftPattern(angle, t));
    float distanceFromSource = length(delta);
    float radialFade = smoothstep(0.03, 0.18, distanceFromSource)
                     * (1.0 - smoothstep(0.72, 1.10, distanceFromSource));
    float topRightMask = smoothstep(0.46, 0.62, uv.x)
                       * smoothstep(0.43, 0.62, uv.y);
    return fan * radialFade * topRightMask * shafts * (0.94 + 0.06 * wave);
  }
`

export function createSharedLightField() {
  return {
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uLightSrc: { value: new THREE.Vector2(1.12, 1.18) },
  }
}

/**
 * Fullscreen abyssal backdrop and refracted ray field with no particle or bubble layers.
 */
export function createUnderwaterBackdropSystem(lightField) {
  const group = new THREE.Group()
  const bgMat = new THREE.ShaderMaterial({
    uniforms: lightField,
    depthWrite: false,
    depthTest: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 1.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec2 uResolution;
      uniform vec2 uLightSrc;
      varying vec2 vUv;
      ${GLSL_LIGHT_FIELD}

      void main() {
        vec3 bottomLeft = srgbToLinear(vec3(3.0, 18.0, 38.0) / 255.0);
        vec3 upperLeft = srgbToLinear(vec3(4.0, 22.0, 46.0) / 255.0);
        vec3 midOcean = srgbToLinear(vec3(6.0, 30.0, 59.0) / 255.0);
        vec3 deepOcean = srgbToLinear(vec3(10.0, 44.0, 82.0) / 255.0);
        vec3 topRightOcean = srgbToLinear(vec3(15.0, 58.0, 102.0) / 255.0);
        vec3 bottomRight = srgbToLinear(vec3(4.0, 21.0, 43.0) / 255.0);
        vec2 aspect = vec2(uResolution.x / max(uResolution.y, 1.0), 1.0);
        vec2 glowDelta = (vUv - vec2(0.85, 0.88)) * aspect;
        float bottomRightFade = smoothstep(0.34, 0.96, vUv.x)
                              * (1.0 - smoothstep(0.02, 0.42, vUv.y));
        vec3 col = mix(bottomLeft, upperLeft, smoothstep(0.0, 1.0, vUv.y));
        col = mix(col, bottomRight, bottomRightFade);

        float broadGlow = (1.0 - smoothstep(0.08, 1.78, length(glowDelta)))
                        * smoothstep(0.0, 0.30, vUv.y);
        col = mix(col, midOcean, broadGlow * 0.94);

        float deepGlow = (1.0 - smoothstep(0.06, 1.04, length(glowDelta)))
                       * smoothstep(0.40, 0.64, vUv.x)
                       * smoothstep(0.36, 0.60, vUv.y);
        col = mix(col, deepOcean, deepGlow * 0.56);

        float cornerGlow = smoothstep(0.52, 0.99, vUv.x)
                         * smoothstep(0.58, 0.98, vUv.y);
        col = mix(col, topRightOcean, cornerGlow);
        col += vec3((hash12(gl_FragCoord.xy) - 0.5) / 255.0);

        float rayIntensity = rayIntensityAtThisAngle(vUv, uResolution, uLightSrc, uTime);
        float rayAlpha = clamp(rayIntensity * 0.22, 0.0, 0.22);
        vec3 rayColor = mix(
          srgbToLinear(vec3(124.0, 196.0, 248.0) / 255.0),
          srgbToLinear(vec3(200.0, 232.0, 255.0) / 255.0),
          rayShaftPattern(lightAngle(vUv, uResolution, uLightSrc), uTime)
        );
        col = mix(max(col, vec3(0.0)), rayColor, rayAlpha);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
  const bgPlane = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bgMat)
  bgPlane.frustumCulled = false
  bgPlane.renderOrder = -20
  group.add(bgPlane)

  return {
    group,
    update(elapsed) {
      lightField.uTime.value = elapsed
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
      ${GLSL_LIGHT_FIELD}
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float shadow = exp(-r * r * 2.15) * smoothstep(1.0, 0.34, r);
        vec3 abyss = srgbToLinear(vec3(2.0, 13.0, 31.0) / 255.0); // #020D1F
        gl_FragColor = vec4(abyss, shadow * 0.92);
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
      ${GLSL_LIGHT_FIELD}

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

        // Preserve the baked stone, terracotta, plants and amber lighting without a milky cool overlay.
        vec3 baseColor = max(cityLinear, vec3(0.0));
        baseColor = clamp((baseColor - 0.5) * 1.035 + 0.5, 0.0, 1.0);

        // Soft dark bottom-rim contact vignette blending stone base seamlessly into #020D1F.
        float bottomRimBlend = 1.0 - smoothstep(0.11, 0.27, clampedUv.y);
        baseColor = mix(baseColor, srgbToLinear(vec3(2.0, 13.0, 31.0) / 255.0), bottomRimBlend * 0.54);
        baseColor = min(baseColor, vec3(0.92));

        // Keep small warm fixtures readable without bathing the entire city in bloom.
        float flicker = 0.94 + 0.06 * sin(uTime * 2.4 + clampedUv.x * 30.0);
        vec3 warmHdr = baseColor * 1.08 + vec3(0.56, 0.25, 0.055) * flicker;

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
 * - Delicate stereographic hex lines with fwidth anti-aliasing, strongest at the rim
 * - Crystal-clear center with synchronized upper-right caustics and glass reflections
 */
export function createStationaryGeodesicDome(lightField) {
  const domeGroup = new THREE.Group()
  const radius = 3.34
  const baseRimY = 0.02

  domeGroup.position.set(0.225, -0.60, 0.04)
  domeGroup.rotation.x = 0.42

  const uniforms = {
    ...lightField,
    uRadius: { value: radius },
    uBaseRimY: { value: baseRimY },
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
      uniform float uTime;
      uniform vec2 uResolution;
      uniform vec2 uLightSrc;
      uniform float uRadius;
      uniform float uBaseRimY;
      varying vec3 vViewPos;
      varying vec3 vViewNormal;
      varying vec3 vLocalPos;
      ${GLSL_LIGHT_FIELD}

      float liquidCaustics(vec2 p, float t) {
        vec2 warpUv = p * 2.0 + vec2(-t * 0.018, -t * 0.014);
        float warpX = valueNoise(warpUv + vec2(1.7, 4.2));
        float warpY = valueNoise(warpUv * 1.31 + vec2(5.1, 0.8));
        vec2 q = p * 4.2 + (vec2(warpX, warpY) - 0.5) * 0.68
               + vec2(-t * 0.032, -t * 0.025);
        float waveA = sin(q.x * 2.0 + q.y * 1.35
                        + sin(q.y * 1.28 + t * 0.15) * 0.46 + t * 0.16);
        float waveB = sin(q.y * 2.15 - q.x * 1.12
                        + sin(q.x * 1.58 - t * 0.12) * 0.38 - t * 0.13);
        float interference = waveA * 0.58 + waveB * 0.42;
        float softRidge = exp(-4.5 * abs(interference));
        float crossingGlow = exp(-4.5 * abs(waveA)) * exp(-4.5 * abs(waveB)) * 0.58;
        return clamp(max(softRidge, crossingGlow), 0.0, 1.0);
      }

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
        vec2 screenUv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
        vec2 screenAspect = vec2(uResolution.x / max(uResolution.y, 1.0), 1.0);
        vec2 sourceDelta = (uLightSrc - screenUv) * screenAspect;
        vec3 L = normalize(vec3(sourceDelta, 0.72));
        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        float rimCoord = 1.0 - ndotv;
        float lightFacing = pow(max(dot(N, L), 0.0), 2.2);
        float fresnelRim = pow(rimCoord, 3.2);

        // The reflected ripples and the background rays share one wave phase and light source.
        float lightFieldAngle = lightAngle(screenUv, uResolution, uLightSrc);
        float lightWave = rayShaftPattern(lightFieldAngle, uTime);

        // Spherical normal projection keeps the smooth fluid swells wrapped around the glass.
        vec2 sphericalUv = N.xy / (0.48 + max(N.z, -0.25) * 0.82);
        float upperArcMask = smoothstep(0.40, 0.68, screenUv.x)
                           * smoothstep(0.48, 0.74, screenUv.y)
                           * smoothstep(-0.08, 0.42, N.y);
        float rimMask = smoothstep(0.12, 0.46, rimCoord);
        float lowerFade = smoothstep(uBaseRimY, uBaseRimY + 0.30 * uRadius, vLocalPos.y);
        float topCrestMask = upperArcMask * rimMask * lowerFade
                           * smoothstep(0.10, 0.72, dot(N, L));
        float ripplePattern = liquidCaustics(sphericalUv, uTime);
        float rippleBrightness = ripplePattern * topCrestMask
                               * mix(0.60, 1.35, lightWave) * 0.55;

        // Unbroken stereographic hexagonal grid with fwidth anti-aliasing
        vec3 p = normalize(vLocalPos);
        vec2 hexUv = (p.xz / (0.72 + max(p.y, -0.3))) * 4.2;
        float d = hexEdgeDist(hexUv);
        float fw = max(fwidth(d), 0.002);
        float hexLine = 1.0 - smoothstep(0.018 - fw, 0.018 + fw, d);
        float hexDensityFade = 1.0 - smoothstep(0.032, 0.09, fw);
        float hexOpacity = mix(0.045, 0.004, smoothstep(0.08, 0.82, ndotv))
                         * smoothstep(0.32, 0.62, screenUv.y)
                         * smoothstep(0.10, 0.46, rimCoord)
                         * hexDensityFade;

        vec3 colRipple = srgbToLinear(vec3(203.0, 235.0, 255.0) / 255.0);
        vec3 colFresnel = srgbToLinear(vec3(155.0, 216.0, 248.0) / 255.0);
        vec3 colHex = srgbToLinear(vec3(94.0, 170.0, 205.0) / 255.0);
        float rimBrightness = fresnelRim * lightFacing * upperArcMask * 0.08;
        float outerGlint = smoothstep(0.88, 0.994, rimCoord) * lightFacing * upperArcMask * 0.30;
        float lowerRim = fresnelRim * (1.0 - upperArcMask) * (1.0 - lowerFade) * 0.06;

        vec3 halfVector = normalize(L + V);
        float specularAngle = max(dot(N, halfVector), 0.0);
        float shoulderMask = upperArcMask * smoothstep(0.16, 0.56, lightFacing);
        float glossySpecular = (pow(specularAngle, 56.0) * 0.42
                              + pow(specularAngle, 24.0) * 0.08)
                              * shoulderMask * mix(0.76, 1.0, lightWave);

        vec3 additiveColor = (
          colRipple * rippleBrightness
          + colFresnel * (rimBrightness + outerGlint + lowerRim)
          + colFresnel * glossySpecular
          + colHex * (hexLine * hexOpacity)
        ) * bottomFade * frontGateFade;

        gl_FragColor = vec4(min(additiveColor, vec3(0.85)), 1.0);
      }
    `,
  })

  const glassMesh = new THREE.Mesh(glassGeo, glassMat)
  glassMesh.renderOrder = 5
  domeGroup.add(glassMesh)

  return {
    domeGroup,
    update() {},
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
