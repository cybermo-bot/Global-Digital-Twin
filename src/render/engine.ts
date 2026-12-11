// Render engine: one WebGL renderer, several views (planet, earth-local, body), each rendered
// into its own HDR target, blended by the zoom position, then one shared effect chain.
// Seamless handoffs between views come from matched cameras plus a short crossfade.

import * as THREE from 'three';
import {
  BloomEffect,
  DepthOfFieldEffect,
  EffectComposer,
  EffectPass,
  NoiseEffect,
  BlendFunction,
  SMAAEffect,
  ShaderPass,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing';
import type { Quality } from '../state/store';

export interface FrameInfo {
  /** Continuous zoom position, 0 planet to 4 body. */
  z: number;
  dt: number;
  time: number;
  /** Fractional simulation day. */
  day: number;
  width: number;
  height: number;
}

export interface View {
  id: 'planet' | 'local' | 'body';
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Blend weight for zoom z (0 hidden, 1 fully visible). */
  weight(z: number): number;
  /** Called every frame while the view has weight > 0. */
  update(f: FrameInfo): void;
  /** Depth of field settings for this view, or null for none. */
  focus?(): { distance: number; range: number; bokeh: number } | null;
  resize?(w: number, h: number): void;
}

export interface QualitySettings {
  pixelRatio: number;
  bloom: boolean;
  dof: boolean;
  grain: boolean;
  shadows: number;
  agentBudget: number;
  smaa: boolean;
}

export const QUALITY: Record<Quality, QualitySettings> = {
  ultra: { pixelRatio: 2, bloom: true, dof: true, grain: true, shadows: 4096, agentBudget: 160000, smaa: true },
  high: { pixelRatio: 1.5, bloom: true, dof: true, grain: true, shadows: 2048, agentBudget: 110000, smaa: true },
  medium: { pixelRatio: 1, bloom: true, dof: false, grain: true, shadows: 1024, agentBudget: 60000, smaa: true },
  low: { pixelRatio: 0.75, bloom: false, dof: false, grain: false, shadows: 0, agentBudget: 30000, smaa: false },
};

const BLEND_SHADER = {
  uniforms: {
    tA: { value: null as THREE.Texture | null },
    tB: { value: null as THREE.Texture | null },
    mixB: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tA;
    uniform sampler2D tB;
    uniform float mixB;
    varying vec2 vUv;
    void main() {
      vec4 a = texture2D(tA, vUv);
      vec4 b = texture2D(tB, vUv);
      gl_FragColor = mix(a, b, mixB);
    }
  `,
};

export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly views: View[] = [];
  private readonly targets = new Map<View, THREE.WebGLRenderTarget>();
  private composer!: EffectComposer;
  private blend!: ShaderPass;
  private blendMaterial!: THREE.ShaderMaterial;
  private effectPass!: EffectPass;
  private dof: DepthOfFieldEffect | null = null;
  private bloom: BloomEffect | null = null;
  private settings: QualitySettings;
  private width = 1;
  private height = 1;
  private last = 0;
  private running = false;
  private fpsSamples: number[] = [];
  /** Called each frame before rendering with (dt, time). */
  onFrame: (dt: number, time: number) => FrameInfo | null = () => null;
  onFps: (fps: number) => void = () => {};
  /** Called when sustained low frame rate suggests a lighter tier. */
  onSlow: () => void = () => {};
  private slowSince = 0;
  readonly gpuInfo: { vendor: string; renderer: string; maxTexture: number; webgl2: boolean };

  constructor(readonly canvas: HTMLCanvasElement, quality: Quality) {
    this.settings = QUALITY[quality];
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
      preserveDrawingBuffer: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const gl = this.renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    this.gpuInfo = {
      vendor: dbg ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)) : 'unknown',
      renderer: dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : 'unknown',
      maxTexture: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)),
      webgl2: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext,
    };
    this.buildComposer();
  }

  get quality(): QualitySettings {
    return this.settings;
  }

  addView(v: View) {
    this.views.push(v);
    this.targets.set(v, this.makeTarget());
    v.resize?.(this.width, this.height);
  }

  private makeTarget(): THREE.WebGLRenderTarget {
    const pr = this.renderer.getPixelRatio();
    const t = new THREE.WebGLRenderTarget(Math.max(1, this.width * pr), Math.max(1, this.height * pr), {
      type: THREE.HalfFloatType,
      depthBuffer: true,
      samples: 0,
    });
    t.depthTexture = new THREE.DepthTexture(t.width, t.height);
    t.depthTexture.type = THREE.UnsignedIntType;
    return t;
  }

  private buildComposer() {
    this.composer?.dispose();
    this.composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType, depthBuffer: false });
    this.blendMaterial = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(BLEND_SHADER.uniforms),
      vertexShader: BLEND_SHADER.vertexShader,
      fragmentShader: BLEND_SHADER.fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.blend = new ShaderPass(this.blendMaterial);
    this.composer.addPass(this.blend);
    const effects = [];
    const s = this.settings;
    if (s.dof) {
      this.dof = new DepthOfFieldEffect(undefined, { worldFocusDistance: 2, worldFocusRange: 1.5, bokehScale: 2.5, resolutionScale: 0.5 });
      effects.push(this.dof);
    } else this.dof = null;
    if (s.bloom) {
      this.bloom = new BloomEffect({ intensity: 0.9, luminanceThreshold: 0.82, luminanceSmoothing: 0.25, mipmapBlur: true, radius: 0.7 });
      effects.push(this.bloom);
    } else this.bloom = null;
    effects.push(new ToneMappingEffect({ mode: ToneMappingMode.AGX }));
    effects.push(new VignetteEffect({ offset: 0.32, darkness: 0.55 }));
    if (s.grain) {
      const n = new NoiseEffect({ premultiply: true, blendFunction: BlendFunction.SOFT_LIGHT });
      n.blendMode.opacity.value = 0.22;
      effects.push(n);
    }
    if (s.smaa) effects.push(new SMAAEffect());
    this.effectPass = new EffectPass(undefined, ...effects);
    this.composer.addPass(this.effectPass);
  }

  setQuality(q: Quality) {
    this.settings = QUALITY[q];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.settings.pixelRatio));
    this.renderer.shadowMap.enabled = this.settings.shadows > 0;
    this.buildComposer();
    this.resize(this.width, this.height);
  }

  resize(w: number, h: number) {
    this.width = Math.max(1, w);
    this.height = Math.max(1, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.settings.pixelRatio));
    this.renderer.setSize(this.width, this.height, false);
    this.composer.setSize(this.width, this.height, false);
    const pr = this.renderer.getPixelRatio();
    for (const [v, t] of this.targets) {
      t.setSize(Math.max(1, Math.round(this.width * pr)), Math.max(1, Math.round(this.height * pr)));
      v.camera.aspect = this.width / this.height;
      v.camera.updateProjectionMatrix();
      v.resize?.(this.width, this.height);
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      this.trackFps(dt, now);
      const f = this.onFrame(dt, now / 1000);
      if (f) this.renderFrame(f);
    };
    requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
  }

  /** Render one frame for an explicit FrameInfo (also used by the deterministic capture mode). */
  renderFrame(f: FrameInfo) {
    const active = this.views
      .map((v) => ({ v, w: v.weight(f.z) }))
      .filter((x) => x.w > 0.001)
      .sort((a, b) => b.w - a.w)
      .slice(0, 2);
    if (active.length === 0) return;
    for (const { v } of active) {
      v.update(f);
      this.renderer.setRenderTarget(this.targets.get(v)!);
      this.renderer.clear();
      this.renderer.render(v.scene, v.camera);
    }
    this.renderer.setRenderTarget(null);
    const [a, b] = active;
    const u = this.blendMaterial.uniforms;
    u.tA.value = this.targets.get(a.v)!.texture;
    u.tB.value = b ? this.targets.get(b.v)!.texture : this.targets.get(a.v)!.texture;
    u.mixB.value = b ? b.w / (a.w + b.w) : 0;
    // Depth of field follows the dominant view.
    if (this.dof) {
      const fo = a.v.focus?.() ?? null;
      const tgt = this.targets.get(a.v)!;
      this.effectPass.mainCamera = a.v.camera;
      this.dof.mainCamera = a.v.camera;
      this.effectPass.setDepthTexture(tgt.depthTexture!);
      if (fo) {
        this.dof.cocMaterial.worldFocusDistance = fo.distance;
        this.dof.cocMaterial.worldFocusRange = fo.range;
        this.dof.bokehScale = fo.bokeh;
      } else {
        this.dof.bokehScale = 0;
      }
    }
    this.composer.render(f.dt);
  }

  private trackFps(dt: number, now: number) {
    if (dt <= 0) return;
    this.fpsSamples.push(1 / dt);
    if (this.fpsSamples.length >= 30) {
      const sorted = [...this.fpsSamples].sort((x, y) => x - y);
      const median = sorted[Math.floor(sorted.length / 2)];
      this.fpsSamples.length = 0;
      this.onFps(median);
      if (median < 27) {
        if (this.slowSince === 0) this.slowSince = now;
        else if (now - this.slowSince > 3000) {
          this.slowSince = 0;
          this.onSlow();
        }
      } else this.slowSince = 0;
    }
  }

  /** Read the current frame as a data URL (used by capture and screenshots). */
  snapshot(): string {
    return this.renderer.domElement.toDataURL('image/png');
  }
}
