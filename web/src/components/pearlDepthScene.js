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
 * Liquid Water Caustic + Fresnel Glass Dome Shader:
 * - Centered quad aligned over the circular city island (+0.225, -0.60), radius ~1.03x perimeter
 * - Analytic hemisphere normal tilted inside fragment shader to match isometric camera
 * - Dual-layer waterCaustic filaments + Fresnel rim, additive blended over diorama
 */
export function createStationaryGeodesicDome(lightField) {
  const domeGroup = new THREE.Group()
  const radius = 3.42
  const diameter = radius * 2

  domeGroup.position.set(0.22, -0.38, 0.04)

  const glassGeo = new THREE.PlaneGeometry(diameter, diameter)
  const glassMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: lightField.uTime,
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      uniform float uTime;
      varying vec2 vUv;

      float waterCaustic(vec2 uv, float time) {
        vec2 p = mod(uv * 6.2831853, 6.2831853) - 250.0;
        vec2 i = p;
        float c = 1.0;
        float inten = 0.005;

        for (int n = 0; n < 5; n++) {
          float t = time * (1.0 - (3.5 / float(n + 1)));
          i = p + vec2(
            cos(t - i.x) + sin(t + i.y),
            sin(t - i.y) + cos(t + i.x)
          );
          float sx = max(abs(sin(i.x + t)), 0.00025);
          float cy = max(abs(cos(i.y + t)), 0.00025);
          c += 1.0 / length(vec2((p.x * inten) / sx, (p.y * inten) / cy));
        }

        c /= 5.0;
        c = 1.17 - pow(c, 1.4);
        // Higher exponent keeps caustic filaments razor-crisp instead of milky
        return clamp(pow(abs(c), 10.5), 0.0, 1.5);
      }

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);

        float sphereMask = 1.0 - smoothstep(0.986, 1.0, r);
        if (sphereMask <= 0.001) {
          gl_FragColor = vec4(0.0);
          return;
        }

        float z = sqrt(max(0.0, 1.0 - r * r));
        vec3 N = vec3(p.x, p.y, z);

        // Aligned directly with the diagonal top-right sun rays
        vec3 L = normalize(vec3(0.78, 0.58, 0.22));

        // Strict directional ray mask: peak on upper-right (12:30–3:30), 0 on left side
        float ndotl = dot(N, L);
        float raySide = smoothstep(0.18, 0.92, ndotl);
        float rayFocus = pow(raySide, 1.8);

        // Tilt normal by ~25 deg to match 3/4 dome perspective
        float cs = 0.9063;
        float sn = 0.4226;
        vec3 Nw = vec3(
          N.x,
          N.y * cs + N.z * sn,
          -N.y * sn + N.z * cs
        );

        // Slightly finer foreshortened UVs across the curved dome shell
        vec2 domeUV = vec2(Nw.x * 0.55, Nw.z * 0.90) / (Nw.y + 0.58);

        float t1 = uTime * 0.28;
        float c1 = waterCaustic(domeUV, t1);
        float c2 = waterCaustic(domeUV * 1.35 + vec2(0.18, -0.11), t1 * 0.85 + 2.1);
        float caustic = c1 * 0.80 + c2 * 0.35;

        // Keep buildings crystal-clear in the center; curved elliptical base seat at 8/4 o'clock
        float rim = 1.0 - N.z;
        // Curved elliptical seat matching the 3/4 isometric circular base of the city
        // Side flanks seat cleanly at y ≈ -0.18; front center fades out well above the gate
        float baseCurveY = -0.18 + 0.16 * (1.0 - p.x * p.x);
        float rimBottomFade = smoothstep(baseCurveY - 0.10, baseCurveY + 0.14, p.y);

        // Extra hard guard so zero glass/rim ever renders below the outer stone base
        rimBottomFade *= smoothstep(-0.34, -0.16, p.y);
        float outerBand = smoothstep(0.32, 0.82, rim);
        float crownBand = smoothstep(0.24, 0.78, p.y) * smoothstep(0.18, 0.65, rim);

        // Shimmer strictly gated by rayFocus (zero shimmer on the left shadow flank)
        float causticMask = clamp(outerBand * 0.85 + crownBand * 0.60, 0.0, 1.0) * rayFocus * rimBottomFade;

        // Razor-thin glass shell: quiet faint edge on left, bright refractive highlight on top-right
        float edgeLine = smoothstep(0.972, 0.993, r) * sphereMask * rimBottomFade;
        float fresnel = pow(rim, 4.8) * rimBottomFade;
        float innerArc = smoothstep(0.86, 0.92, r) * (1.0 - smoothstep(0.92, 0.965, r)) * rayFocus * rimBottomFade;

        vec3 cyanTint = vec3(0.30, 0.76, 1.00);
        vec3 iceWhite = vec3(0.84, 0.96, 1.00);
        vec3 pureWhite = vec3(1.00, 1.00, 1.00);

        vec3 col = vec3(0.0);
        // Minimal clear glass tint (no milky halo)
        col += cyanTint * fresnel * (0.06 + 0.24 * rayFocus);
        // Delicate glass outline all around, brightening smoothly where rays strike
        col += mix(cyanTint, pureWhite, 0.30 + 0.55 * rayFocus) * edgeLine * (0.18 + 0.72 * rayFocus);
        // Subtle secondary upper-right refractive sheen
        col += iceWhite * innerArc * 0.22;
        // Crisp dancing caustic filaments strictly on the ray-facing side
        col += mix(cyanTint, iceWhite, clamp(caustic, 0.0, 1.0)) * caustic * causticMask * 0.82;
        col += pureWhite * pow(caustic, 2.0) * causticMask * 0.55;

        col *= sphereMask;
        float alpha = clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0);

        gl_FragColor = vec4(col, alpha);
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
