// Sky for the earth-local view: a dome that follows the camera, blue overhead fading to the haze at
// the horizon, a sun disc with a soft glow, and darkening towards space as the camera climbs.

import * as THREE from 'three';
import { LOCAL_GLSL, LOCAL_UNIFORMS } from './common';

export function createSky() {
  const uniforms = { ...LOCAL_UNIFORMS, uAltitude: { value: 0 } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      ${LOCAL_GLSL}
      uniform float uAltitude;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        // The horizon drops below level as the camera climbs (geometric dip of the horizon).
        float dip = -sqrt(max(0.0, 2.0 * uAltitude / uEarthRadius));
        float h = d.y - dip;
        vec3 zenith = uSkyColour * 0.62;
        vec3 col = mix(uHazeColour * 1.08, zenith, smoothstep(0.0, 0.42, h));
        col = mix(col, uHazeColour * 0.7, smoothstep(0.0, -0.08, h));
        float s = max(dot(d, uSunDir), 0.0);
        col += uSunColour * (pow(s, 1800.0) * 40.0 + pow(s, 60.0) * 0.08 + pow(s, 6.0) * 0.04);
        // Space above: the sky thins to black from about 20 km up, keeping a bright limb at the horizon.
        float space = smoothstep(2.0e4, 1.5e5, uAltitude);
        vec3 limb = uHazeColour * 0.9 * exp(-abs(h) * 30.0);
        col = mix(col, vec3(0.002, 0.003, 0.008) + limb, space);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return {
    mesh,
    update(camera: THREE.PerspectiveCamera, altitudeM: number) {
      mesh.position.copy(camera.position);
      mesh.scale.setScalar(camera.far * 0.9);
      uniforms.uAltitude.value = altitudeM;
      mesh.updateMatrixWorld();
    },
  };
}
