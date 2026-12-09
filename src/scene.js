import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import {
  EffectComposer,
  RenderPass,
  EffectPass,
  BloomEffect,
  VignetteEffect,
  BrightnessContrastEffect,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import { createMetallicSphere, createVioletRing, createCavernWater } from './shaders.js';

const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smoothstep = (edge0, edge1, x) => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

function detectLowPower() {
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth < 768;
  const lowCores = (navigator.hardwareConcurrency || 4) <= 4;
  return isMobile || lowCores;
}

export class DropScene {
  constructor(canvas, { onProgress, onReady } = {}) {
    this.canvas = canvas;
    this.onProgress = onProgress;
    this.onReady = onReady;

    this.isLowPower = detectLowPower();
    this.scrollProgress = 0;
    this.targetScroll = 0;
    this.pointer = { x: 0, y: 0, targetX: 0, targetY: 0 };
    this.isVisible = true;
    this.clock = new THREE.Clock();

    this.metrics = {
      assetsLoaded: [],
      assetsFailed: [],
      fps: 0,
      drawCalls: 0,
      triangles: 0,
      isLowPower: this.isLowPower,
    };
    this._fpsFrames = 0;
    this._fpsAccum = 0;

    // Reusable objects (never allocate in animation loop)
    this._lookTarget = new THREE.Vector3(0, 11.4, 0);
    this._lightColorCool = new THREE.Color('#eef0ff');
    this._lightColorViolet = new THREE.Color('#8e5cff');
    this._lightColorCyan = new THREE.Color('#5ce1ff');
    this._tmpColor = new THREE.Color();

    this._initRenderer();
    this._initScene();
    this._initPostProcessing();
    this._initEvents();
    this._loadAssets();
    this._exposeDebug();
    this._animate();
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
    });

    const maxDpr = this.isLowPower ? 1.25 : 1.75;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping; // Handled by postprocessing ToneMappingEffect
    this.renderer.shadowMap.enabled = !this.isLowPower;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#020206');
    this.scene.fog = new THREE.FogExp2('#020206', 0.036);

    const aspect = window.innerWidth / window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(44, aspect, 0.1, 120);
    this.camera.position.set(0, 11.4, 5.2);

    // Restrained studio fill — reveals obsidian facets without washing out shadows
    this.hemiLight = new THREE.HemisphereLight('#9aa4d4', '#161422', 0.44);
    this.scene.add(this.hemiLight);

    this.ambientLight = new THREE.AmbientLight('#8c92b0', 0.22);
    this.scene.add(this.ambientLight);

    // Soft directional key to sculpt rock geometry & hand contours subtly
    this.keyLight = new THREE.DirectionalLight('#d4dcff', 0.78);
    this.keyLight.position.set(-2.5, 16, 8.5);
    this.scene.add(this.keyLight);

    // Restrained violet raking rim light on left canyon edges
    this.rimLight = new THREE.DirectionalLight('#6b46d9', 0.75);
    this.rimLight.position.set(-7.5, 11, -4.0);
    this.scene.add(this.rimLight);

    // Restrained cyan raking rim light on right canyon edges
    this.cyanRimLight = new THREE.DirectionalLight('#2a8eb8', 0.55);
    this.cyanRimLight.position.set(7.5, 10, -3.5);
    this.scene.add(this.cyanRimLight);

    // Dynamic point light carried by the descending sphere
    this.sphereLight = new THREE.PointLight('#eef2ff', 18, 24, 2.0);
    this.sphereLight.position.set(0, 10.85, 1.45);
    if (!this.isLowPower) {
      this.sphereLight.castShadow = true;
      this.sphereLight.shadow.mapSize.set(512, 512);
      this.sphereLight.shadow.bias = -0.001;
    }
    this.scene.add(this.sphereLight);

    // Subtle cavern finale accent lights — faded in smoothly in the cavern
    this.cavernRim = new THREE.PointLight('#6a48e0', 0, 15, 2.0);
    this.cavernRim.position.set(-3.8, 0.1, 2.2);
    this.scene.add(this.cavernRim);

    this.cavernCyanFill = new THREE.PointLight('#2b9ec2', 0, 15, 2.0);
    this.cavernCyanFill.position.set(3.4, 0.2, 2.0);
    this.scene.add(this.cavernCyanFill);

    this.handKey = new THREE.PointLight('#cfd8f5', 0, 12, 2.0);
    this.handKey.position.set(-1.5, 0.4, 3.2);
    this.scene.add(this.handKey);
  }

  _initPostProcessing() {
    this.composer = new EffectComposer(this.renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: this.isLowPower ? 0 : 4,
    });

    const renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(renderPass);

    const bloom = new BloomEffect({
      mipmapBlur: true,
      luminanceThreshold: 0.96,
      luminanceSmoothing: 0.25,
      intensity: 0.2,
      radius: 0.52,
    });

    const contrast = new BrightnessContrastEffect({
      brightness: 0.0,
      contrast: 0.04,
    });

    const vignette = new VignetteEffect({
      eskil: false,
      offset: 0.44,
      darkness: 0.38,
    });

    const toneMapping = new ToneMappingEffect({
      mode: ToneMappingMode.ACES_FILMIC,
    });

    this.composer.addPass(new EffectPass(this.camera, bloom, contrast, vignette, toneMapping));
  }

  _loadAssets() {
    const manager = new THREE.LoadingManager();

    manager.onProgress = (url, loaded, total) => {
      if (this.onProgress && total > 0) {
        this.onProgress(Math.round((loaded / total) * 100));
      }
    };

    manager.onError = (url) => {
      this.metrics.assetsFailed.push(url);
    };

    manager.onLoad = () => {
      if (this.onProgress) this.onProgress(100);
      if (this.onReady) this.onReady();
    };

    const texLoader = new THREE.TextureLoader(manager);
    const exrLoader = new EXRLoader(manager);
    const gltfLoader = new GLTFLoader(manager);
    gltfLoader.setMeshoptDecoder(MeshoptDecoder);

    const track = (name) => this.metrics.assetsLoaded.push(name);

    // 1. Studio HDRI Environment (.exr -> PMREM)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    exrLoader.load('/assets/environment/obsidian-studio-1k.exr', (exrTex) => {
      const envRT = pmrem.fromEquirectangular(exrTex);
      this.scene.environment = envRT.texture;
      this.scene.environmentIntensity = 0.92;
      if (this.scene.environmentRotation) {
        this.scene.environmentRotation.y = 2.848;
      }
      exrTex.dispose();
      pmrem.dispose();
      track('environment/obsidian-studio-1k.exr');
    });

    // 2. Iridescent Emissive Map (sRGB, tileable) -> Floating Metallic Sphere
    const iridescentMap = texLoader.load('/assets/textures/iridescent-emissive.png', () => {
      track('textures/iridescent-emissive.png');
    });
    iridescentMap.colorSpace = THREE.SRGBColorSpace;
    iridescentMap.wrapS = THREE.RepeatWrapping;
    iridescentMap.wrapT = THREE.RepeatWrapping;

    const sphereObj = createMetallicSphere(iridescentMap, this.isLowPower);
    this.sphere = sphereObj.mesh;
    this.sphereUniforms = sphereObj.uniforms;
    this.sphere.position.set(0, 11.6, 0);
    this.scene.add(this.sphere);

    // 3. Glowing Violet Ring (native Three.js geometry + custom Fresnel shader)
    const ringObj = createVioletRing(this.isLowPower);
    this.ring = ringObj.group;
    this.ringUniforms = ringObj.uniforms;
    this.ring.position.set(-0.78, 5.4, 0.05);
    this.ring.rotation.set(1.36, 0.22, -2.2);
    this.scene.add(this.ring);

    // 4. Reflective Cavern Water (tangent-space +Y normal map, NoColorSpace, RepeatWrapping)
    const waterNormalMap = texLoader.load('/assets/textures/water-normal.png', () => {
      track('textures/water-normal.png');
    });
    waterNormalMap.colorSpace = THREE.NoColorSpace;
    waterNormalMap.wrapS = THREE.RepeatWrapping;
    waterNormalMap.wrapT = THREE.RepeatWrapping;

    this.water = createCavernWater(waterNormalMap, this.isLowPower);
    this.scene.add(this.water);

    // 5. Hero Logo Plane positioned cleanly above the sphere so AW & Abdul Wasay stay unobstructed
    const heroLogoTex = texLoader.load('/assets/branding/aw-hero-logo.png', () => {
      track('branding/aw-hero-logo.png');
    });
    heroLogoTex.colorSpace = THREE.SRGBColorSpace;
    const logoPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(4.4, 2.2),
      new THREE.MeshBasicMaterial({
        map: heroLogoTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.96,
      })
    );
    logoPlane.position.set(0, 12.78, -1.65);
    logoPlane.name = 'hero-logo-plane';
    this.heroLogo = logoPlane;
    this.scene.add(logoPlane);

    // 6. Obsidian Detail Textures (NoColorSpace, RepeatWrapping)
    const obsidianNormal = texLoader.load('/assets/textures/obsidian-normal.png', () => {
      track('textures/obsidian-normal.png');
    });
    obsidianNormal.colorSpace = THREE.NoColorSpace;
    obsidianNormal.wrapS = THREE.RepeatWrapping;
    obsidianNormal.wrapT = THREE.RepeatWrapping;
    obsidianNormal.repeat.set(2, 2);

    const obsidianRoughness = texLoader.load('/assets/textures/obsidian-roughness.png', () => {
      track('textures/obsidian-roughness.png');
    });
    obsidianRoughness.colorSpace = THREE.NoColorSpace;
    obsidianRoughness.wrapS = THREE.RepeatWrapping;
    obsidianRoughness.wrapT = THREE.RepeatWrapping;
    obsidianRoughness.repeat.set(2, 2);

    // 7. Obsidian Rock GLB -> InstancedMesh Canyon Walls & Cavern Stones (1 draw call)
    gltfLoader.load('/assets/models/obsidian-rock.glb', (gltf) => {
      let rockMesh = null;
      gltf.scene.traverse((child) => {
        if (child.isMesh && !rockMesh) rockMesh = child;
      });
      if (!rockMesh) return;

      // Moody dark volcanic charcoal (#18181f) — sculpted facets visible without excessive brightness
      const rockMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color('#18181f'),
        roughness: 0.78,
        metalness: 0.14,
        envMapIntensity: 0.52,
        normalMap: obsidianNormal,
        normalScale: new THREE.Vector2(0.8, 0.8),
        roughnessMap: obsidianRoughness,
      });

      // 8 obsidian cliff & cavern floor placements — hero cliffs sit low at the banner's bottom edge
      const placements = [
        // Upper hero canyon walls (positioned low so spires frame the bottom of the Hero banner, never top/center)
        { pos: [-4.15, 2.35, -1.2], rot: [0.06, 0.6, -0.14], scale: [5.0, 5.1, 4.8] },
        { pos: [4.2, 2.25, -1.3], rot: [-0.05, -2.4, 0.12], scale: [5.1, 5.2, 4.9] },
        // Mid-chasm canyon walls (around the glowing violet ring)
        { pos: [-4.7, -0.4, -0.9], rot: [0.12, 1.9, -0.08], scale: [5.1, 5.4, 4.9] },
        { pos: [4.75, -0.2, -1.0], rot: [-0.1, -0.8, 0.1], scale: [5.2, 5.5, 5.0] },
        // Lower cavern walls framing the water
        { pos: [-5.3, -3.8, -2.5], rot: [0.05, 0.9, -0.15], scale: [5.8, 5.1, 5.4] },
        { pos: [5.2, -3.7, -2.3], rot: [-0.08, -1.6, 0.14], scale: [5.7, 5.0, 5.2] },
        // Submerged cavern altar stones near water level
        { pos: [2.7, -3.2, 0.8], rot: [0.18, 2.3, 0.08], scale: [2.2, 1.5, 2.0] },
        { pos: [-3.3, -3.3, -0.2], rot: [-0.14, 0.4, -0.1], scale: [2.4, 1.4, 2.2] },
      ];

      const instancedRocks = new THREE.InstancedMesh(rockMesh.geometry, rockMat, placements.length);
      instancedRocks.name = 'obsidian-canyon-rocks';
      instancedRocks.receiveShadow = !this.isLowPower;

      const dummy = new THREE.Object3D();
      placements.forEach((p, idx) => {
        dummy.position.set(...p.pos);
        dummy.rotation.set(...p.rot);
        dummy.scale.set(...p.scale);
        dummy.updateMatrix();
        instancedRocks.setMatrixAt(idx, dummy.matrix);
      });
      instancedRocks.instanceMatrix.needsUpdate = true;

      this.rocks = instancedRocks;
      this.scene.add(instancedRocks);
      track('models/obsidian-rock.glb');
    });

    // 8. Sculpted Left Hand GLB -> Rising from the cavern water in the finale
    gltfLoader.load('/assets/models/sculpted-left-hand.glb', (gltf) => {
      const handGroup = gltf.scene;
      handGroup.name = 'sculpted-left-hand';

      handGroup.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = !this.isLowPower;
          child.receiveShadow = !this.isLowPower;
          if (child.material) {
            child.material.color = new THREE.Color('#14141a');
            child.material.metalness = 0.72;
            child.material.roughness = 0.46;
            child.material.envMapIntensity = 0.75;
            child.material.needsUpdate = true;
          }
        }
      });

      // Model raw height is ~0.244m -> scale 10.6 gives sleek sculpted proportion rising from dark water
      handGroup.scale.setScalar(10.6);
      handGroup.position.set(-2.05, -4.9, 1.05);
      handGroup.rotation.set(0.06, 0.72, -0.08);

      this.hand = handGroup;
      this.scene.add(handGroup);
      track('models/sculpted-left-hand.glb');
    });
  }

  setScrollProgress(progress) {
    this.targetScroll = clamp01(progress);
  }

  _updateChoreography(elapsed, dt) {
    // Smooth scroll interpolation — hold cavern finale cleanly behind pre-footer & glass footer
    const damp = 1 - Math.exp(-7.5 * dt);
    this.scrollProgress = lerp(this.scrollProgress, this.targetScroll, damp);
    const p = clamp01(this.scrollProgress / 0.86);

    // Subtle pointer parallax (desktop only)
    this.pointer.x = lerp(this.pointer.x, this.pointer.targetX, damp * 0.6);
    this.pointer.y = lerp(this.pointer.y, this.pointer.targetY, damp * 0.6);

    // Responsive zoom adjustment on narrow mobile viewports
    const isNarrow = window.innerWidth < 768;
    const zBoost = isNarrow ? 1.8 : 0;

    // 1. Camera descent path (y: 11.4 -> -0.35, z: 5.2 -> 6.1)
    const camY = lerp(11.4, -0.35, p);
    const camZ = lerp(5.2, 6.1, smoothstep(0.0, 1.0, p)) + zBoost + Math.sin(p * Math.PI) * 0.6;
    const camX = Math.sin(p * Math.PI * 1.15) * 0.35 + this.pointer.x * 0.25;

    this.camera.position.set(camX, camY + this.pointer.y * 0.14, camZ);
    this._lookTarget.set(0, camY - lerp(0.0, 0.25, p), 0);
    this.camera.lookAt(this._lookTarget);

    // 2. Floating Metallic Sphere descent, scale & iridescent ignition
    if (this.sphere && this.sphereUniforms) {
      const floatY = Math.sin(elapsed * 1.15) * 0.06;
      // Start lower in the hero so the AW / Abdul Wasay logo stays completely unobstructed
      const heroOffset = (1 - smoothstep(0.0, 0.2, p)) * -0.92;
      const sphereY = lerp(11.6, -0.25, p) + heroOffset + floatY;
      this.sphere.position.set(0, sphereY, 0);

      // Refined hero scale -> shrinks into the narrow chasm -> expands in the cavern
      const shrinkPhase = smoothstep(0.0, 0.22, p);
      const growPhase = smoothstep(0.58, 0.94, p);
      const scale = lerp(0.84, 0.62, shrinkPhase) + growPhase * 0.48;
      this.sphere.scale.setScalar(scale);

      this.sphere.rotation.y = elapsed * 0.18 + p * 2.4;
      this.sphere.rotation.x = Math.sin(elapsed * 0.35) * 0.12;

      // Ignite iridescent shader as sphere passes through the glowing violet ring (26% -> 42%)
      const reveal = smoothstep(0.25, 0.44, p);
      this.sphereUniforms.uTime.value = elapsed;
      this.sphereUniforms.uReveal.value = reveal;

      // Sync sphere light position & restrained color shift
      this.sphereLight.position.set(0, sphereY + 0.2, 1.15);
      this._tmpColor.copy(this._lightColorCool).lerp(this._lightColorViolet, reveal);
      if (p > 0.7) {
        this._tmpColor.lerp(this._lightColorCyan, smoothstep(0.7, 1.0, p) * 0.28);
      }
      this.sphereLight.color.copy(this._tmpColor);
      this.sphereLight.intensity = lerp(18, 24, reveal);
    }

    // 3. Hero logo drifts gently upward and fades as camera leaves the surface
    if (this.heroLogo) {
      const fadeOut = smoothstep(0.04, 0.18, p);
      this.heroLogo.position.y = 12.78 + fadeOut * 0.45;
      this.heroLogo.material.opacity = (1 - fadeOut) * 0.96;
      this.heroLogo.visible = p < 0.22;
    }

    // 4. Glowing Violet Ring rotation (tilted cleanly to avoid overlapping right-side copy)
    if (this.ring && this.ringUniforms) {
      this.ringUniforms.uTime.value = elapsed;
      const ringProgress = smoothstep(0.16, 0.54, p);
      this.ring.rotation.z = lerp(-2.2, -0.7, ringProgress) + elapsed * 0.08;
      this.ring.rotation.x = lerp(1.36, 1.18, ringProgress);
    }

    // 5. Sculpted Obsidian Hand rising from the reflective cavern water (72% -> 96%)
    const cavernPresence = smoothstep(0.56, 0.86, p);
    this.cavernRim.intensity = cavernPresence * 5.2;
    this.cavernCyanFill.intensity = cavernPresence * 3.2;
    this.handKey.intensity = cavernPresence * 4.5;

    if (this.hand) {
      const handRise = smoothstep(0.72, 0.96, p);
      this.hand.position.y = lerp(-4.9, -2.02, handRise);
      this.hand.rotation.y = lerp(0.58, 0.82, handRise) + Math.sin(elapsed * 0.5) * 0.025;
      this.hand.visible = p > 0.55;
    }

    // 6. Animated reflective cavern water ripples
    if (this.water && this.water.material.uniforms.time) {
      this.water.material.uniforms.time.value += dt * 0.45;
      // Only render planar reflection when approaching or inside the cavern
      this.water.visible = p > 0.48;
    }
  }

  _animate() {
    this._raf = requestAnimationFrame(() => this._animate());
    if (!this.isVisible) return;

    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;

    this._updateChoreography(elapsed, dt);
    this.composer.render(dt);

    // Lightweight FPS & draw-call telemetry
    this._fpsFrames += 1;
    this._fpsAccum += dt;
    if (this._fpsAccum >= 0.5) {
      this.metrics.fps = Math.round(this._fpsFrames / this._fpsAccum);
      this.metrics.drawCalls = this.renderer.info.render.calls;
      this.metrics.triangles = this.renderer.info.render.triangles;
      this.canvas.dataset.metrics = JSON.stringify({
        fps: this.metrics.fps,
        drawCalls: this.metrics.drawCalls,
        triangles: this.metrics.triangles,
        loaded: this.metrics.assetsLoaded.length,
        failed: this.metrics.assetsFailed.length,
        scroll: +this.scrollProgress.toFixed(2),
      });
      this._fpsFrames = 0;
      this._fpsAccum = 0;
    }
  }

  _initEvents() {
    this._onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
      this.composer.setSize(w, h, false);
    };

    this._onPointerMove = (e) => {
      if (this.isLowPower) return;
      this.pointer.targetX = (e.clientX / window.innerWidth - 0.5) * 2;
      this.pointer.targetY = -(e.clientY / window.innerHeight - 0.5) * 2;
    };

    this._onVisibility = () => {
      this.isVisible = !document.hidden;
      if (this.isVisible) this.clock.getDelta();
    };

    window.addEventListener('resize', this._onResize);
    window.addEventListener('pointermove', this._onPointerMove, { passive: true });
    document.addEventListener('visibilitychange', this._onVisibility);
  }

  _exposeDebug() {
    window.__DROP_DEBUG__ = {
      getMetrics: () => ({
        ...this.metrics,
        scrollProgress: +this.scrollProgress.toFixed(3),
        cameraY: +this.camera.position.y.toFixed(2),
        handY: this.hand ? +this.hand.position.y.toFixed(2) : null,
        hasEnvironment: !!this.scene.environment,
        hasRocks: !!this.rocks,
        hasHand: !!this.hand,
      }),
    };
  }

  dispose() {
    cancelAnimationFrame(this._raf);
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('pointermove', this._onPointerMove);
    document.removeEventListener('visibilitychange', this._onVisibility);
    this.composer.dispose();
    this.renderer.dispose();
  }
}
