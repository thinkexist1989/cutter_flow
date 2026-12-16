import * as THREE from "three";
import { Water } from "three/addons/objects/Water.js";

// Periodic slopes for the short wind waves. Integer frequencies keep the tile
// seamless. Summing line waves here costs no trigonometry per pixel at runtime.
function waveSlopes() {
  const n = 256;
  const x = new Float32Array(n * n), y = new Float32Array(n * n);
  const sine = Float32Array.from({ length: n }, (_, i) => Math.sin(i * 2 * Math.PI / n));
  for (let k = 1; k <= 72; k++) {
    const length = 3 + k ** 1.05;
    const angle = 0.5 + 1.1 * Math.sin(13.74 * k);
    const u = Math.round(length * Math.cos(angle)), v = Math.round(length * Math.sin(angle));
    const amplitude = 0.2 / Math.pow(length, 1.25);
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < n; col++) {
        const slope = sine[(col * u + row * v + k * k) & 255] * amplitude;
        x[row * n + col] += u * slope;
        y[row * n + col] += v * slope;
      }
    }
  }
  const pixels = new Uint8ClampedArray(n * n * 4);
  for (let i = 0; i < x.length; i++) {
    pixels[i * 4] = 128 + x[i] * 85;
    pixels[i * 4 + 1] = 128 + y[i] * 85;
    pixels[i * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(new Uint8Array(pixels.buffer), n, n);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function createOcean(sunDirection) {
  // Concentrate vertices near the platform and stretch the outer rows to the horizon.
  const surface = new THREE.PlaneGeometry(2, 2, 200, 200);
  const pos = surface.attributes.position;
  const spread = t => 28 * t + 960 * t ** 7;
  for (let i = 0; i < pos.count; i++) pos.setXY(i, spread(pos.getX(i)), spread(pos.getY(i)));

  // Water supplies the clipped mirror camera and UV projection. The custom
  // material uses the station's XY water plane and metre-scale wave periods.
  const water = new Water(surface, {
    textureWidth: 640, textureHeight: 384, waterNormals: waveSlopes(), sunDirection
  });
  water.name = "Sea";
  water.position.z = -2.05;
  water.material.vertexShader = /* glsl */`
    uniform mat4 textureMatrix;
    uniform float time;
    varying vec4 mirrorCoord;
    varying vec4 worldPosition;
    varying vec3 slope;
    void main() {
      vec2 p = position.xy;
      vec3 phase = vec3(dot(p, vec2(.9, .52)), dot(p, vec2(-.57, 1.7)), dot(p, vec2(2.5, .33)))
                 - time * vec3(1.23, 1.75, 2.38);
      vec3 amplitude = vec3(.077, .046, .019) * (1. - smoothstep(50., 150., length(p)));
      vec3 d = amplitude * cos(phase);
      slope = vec3(-dot(d, vec3(.9,-.57,2.5)), -dot(d, vec3(.52,1.7,.33)), 1.);
      worldPosition = modelMatrix * vec4(p, dot(sin(phase), amplitude), 1.);
      mirrorCoord = textureMatrix * worldPosition;
      gl_Position = projectionMatrix * viewMatrix * worldPosition;
    }
  `;
  water.material.fragmentShader = /* glsl */`
    uniform sampler2D mirrorSampler, normalSampler;
    uniform float time;
    uniform vec3 sunDirection;
    varying vec4 mirrorCoord;
    varying vec4 worldPosition;
    varying vec3 slope;
    vec2 ripple(vec2 uv) { return texture2D(normalSampler, uv).rg - .5; }
    void main() {
      vec2 p = worldPosition.xy;
      vec3 eyeRay = cameraPosition - worldPosition.xyz;
      float dist = length(eyeRay);
      vec3 viewDir = eyeRay / dist;
      vec2 capillary = ripple(p * .16 - time * vec2(.034,.009))
                     + ripple(p.yx * .29 + time * vec2(.012,.041)).yx * .52
                     + ripple(p * .037 - time * vec2(.014,.02)) * 1.18
                     + ripple(p * .008 - time * vec2(.007,.002)) * .54;
      vec3 N = normalize(slope + vec3(capillary * .58, 0.));
      float cosTheta = clamp(dot(viewDir, N), 0., 1.);
      float fresnel = .058 + .64 * pow(1. - cosTheta, 4.8);
      vec2 reflectedUv = mirrorCoord.xy / mirrorCoord.w + N.xy * (.055 + .9 / dist);
      vec3 sky = texture2D(mirrorSampler, clamp(reflectedUv, .001, .999)).rgb;
      float sun = max(0., dot(reflect(-viewDir, N), sunDirection));
      vec3 scatter = mix(vec3(.004,.036,.073), vec3(.008,.129,.183),
                         clamp(.23 + .55 * cosTheta + worldPosition.z + 2.05, 0., 1.));
      vec3 sea = mix(scatter, sky, fresnel) + vec3(1.,.94,.77) * (pow(sun,350.)*7. + pow(sun,30.)*.12);
      // Aerated water along the wetted sides of the dredger.
      vec2 hull = abs(p - vec2(-42., 0.)) - vec2(35.5, 6.42);
      float edge = length(max(hull, vec2(0.)));
      float froth = smoothstep(.03, .37, capillary.x - capillary.y + .15 * sin(p.x * 1.2 - time));
      sea += vec3(.44, .69, .71) * froth * (1. - smoothstep(.03, 1.35, edge));
      sea = mix(sea, vec3(.59, .86, 1.10), smoothstep(120., 905., dist));
      gl_FragColor = vec4(sea, 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `;
  // Re-use the reflection between camera moves. Waves still animate each frame.
  const reflect = water.onBeforeRender;
  const previousView = new THREE.Matrix4();
  let lastRefresh = -Infinity;
  water.onBeforeRender = function (renderer, scene, camera, ...args) {
    const time = water.material.uniforms.time.value;
    if (time - lastRefresh < .125 && previousView.equals(camera.matrixWorld)) return;
    previousView.copy(camera.matrixWorld);
    lastRefresh = time;
    reflect.call(this, renderer, scene, camera, ...args);
  };
  return water;
}
