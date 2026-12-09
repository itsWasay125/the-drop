import * as THREE from 'three';
import { Water } from 'three/addons/objects/Water.js';

/**
 * Floating metallic obsidian sphere with subtle liquid vertex displacement
 * and an animated iridescent emissive shader revealed during the descent.
 */
export function createMetallicSphere(iridescentMap, isLowPower = false) {
  const segments = isLowPower ? 56 : 96;
  const geometry = new THREE.SphereGeometry(1.05, segments, segments);

  const uniforms = {
    uTime: { value: 0 },
    uReveal: { value: 0 },
    uIridescentMap: { value: iridescentMap },
  };

  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#20202a'),
    metalness: 0.9,
    roughness: 0.2,
    envMapIntensity: 2.1,
    clearcoat: 0.45,
    clearcoatRoughness: 0.22,
    iridescence: 0.45,
    iridescenceIOR: 1.4,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uReveal = uniforms.uReveal;
    shader.uniforms.uIridescentMap = uniforms.uIridescentMap;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        varying vec3 vObjPos;
        varying vec3 vObjNormal;
        varying vec3 vWorldNormal;
        varying vec3 vWorldPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vObjPos = position;
        vObjNormal = normalize(objectNormal);
        float wave =
          sin(position.x * 3.2 + uTime * 0.85) *
          cos(position.y * 2.9 - uTime * 0.7) *
          sin(position.z * 2.6 + uTime * 0.55);
        transformed += objectNormal * (wave * 0.015);`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 wp = modelMatrix * vec4(transformed, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uReveal;
        uniform sampler2D uIridescentMap;
        varying vec3 vObjPos;
        varying vec3 vObjNormal;
        varying vec3 vWorldNormal;
        varying vec3 vWorldPos;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Object-space triplanar projection eliminates spherical UV seams & pole pinching
        vec3 triBlend = pow(abs(normalize(vObjNormal)), vec3(4.0));
        triBlend /= max(triBlend.x + triBlend.y + triBlend.z, 0.0001);

        vec3 pFlow = vObjPos * 0.52;
        vec2 drift1 = vec2(uTime * 0.032, -uTime * 0.024);
        vec2 drift2 = vec2(-uTime * 0.021, uTime * 0.028);

        vec3 sx = texture2D(uIridescentMap, pFlow.yz + drift1).rgb;
        vec3 sy = texture2D(uIridescentMap, pFlow.xz + drift2).rgb;
        vec3 sz = texture2D(uIridescentMap, pFlow.xy - drift1).rgb;
        vec3 liquid = sx * triBlend.x + sy * triBlend.y + sz * triBlend.z;

        vec3 viewDirW = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(normalize(vWorldNormal), viewDirW), 0.0), 2.8);

        vec3 coolRim = vec3(0.45, 0.52, 0.85) * fresnel * 0.28;
        vec3 violetRim = vec3(0.32, 0.14, 0.95) * fresnel * 0.42;
        vec3 cyanAccent = vec3(0.12, 0.72, 0.92) * pow(fresnel, 3.2) * 0.32;
        vec3 ignited = (liquid * 0.85 + violetRim * 0.95 + cyanAccent) * uReveal;

        // Subtle studio metallic rim before ignition, seamless iridescent sheen after ring pass
        totalEmissiveRadiance += coolRim + violetRim * 0.16 + ignited;`
      );
  };

  material.customProgramCacheKey = () => 'obsidian-iridescent-sphere-v2';

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'floating-metallic-sphere';
  mesh.castShadow = true;

  return { mesh, uniforms };
}

/**
 * Dual-ring assembly: refined slender violet Fresnel outer torus
 * paired with an inset dark metallic inner core.
 */
export function createVioletRing(isLowPower = false) {
  const group = new THREE.Group();
  group.name = 'glowing-violet-ring';

  const radialSegs = isLowPower ? 18 : 28;
  const tubularSegs = isLowPower ? 72 : 128;

  const outerGeo = new THREE.TorusGeometry(1.66, 0.02, radialSegs, tubularSegs);
  const uniforms = {
    uTime: { value: 0 },
    uIntensity: { value: 1.0 },
  };

  const outerMat = new THREE.ShaderMaterial({
    uniforms,
    transparent: false,
    vertexShader: `
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uIntensity;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(normalize(vNormalW), viewDir), 0.0), 2.0);
        float travel = 0.86 + 0.14 * sin(vUv.x * 12.56637 + uTime * 1.6);
        vec3 coreViolet = vec3(0.32, 0.16, 0.86);
        vec3 coolEdge = vec3(0.52, 0.34, 0.98);
        vec3 col = mix(coreViolet, coolEdge, fresnel * 0.55);
        // Restrained luminance so the ring glows cleanly without washing out copy
        gl_FragColor = vec4(col * (0.76 + fresnel * 0.44) * travel * uIntensity, 1.0);
      }
    `,
  });

  const outerRing = new THREE.Mesh(outerGeo, outerMat);
  outerRing.name = 'violet-ring-outer';
  group.add(outerRing);

  const innerGeo = new THREE.TorusGeometry(1.66, 0.014, 16, tubularSegs);
  const innerMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#1b1a24'),
    metalness: 0.75,
    roughness: 0.35,
  });
  const innerRing = new THREE.Mesh(innerGeo, innerMat);
  innerRing.scale.setScalar(0.985);
  innerRing.name = 'violet-ring-core';
  group.add(innerRing);

  return { group, uniforms };
}

/**
 * Reflective dark obsidian cavern water with animated tangent-space normal ripples.
 */
export function createCavernWater(waterNormalMap, isLowPower = false) {
  const res = isLowPower ? 512 : 1024;
  const geometry = new THREE.PlaneGeometry(54, 54);

  const water = new Water(geometry, {
    textureWidth: res,
    textureHeight: res,
    waterNormals: waterNormalMap,
    sunDirection: new THREE.Vector3(0.0, 0.95, 0.2).normalize(),
    sunColor: 0x2a1f66,
    waterColor: 0x020207,
    distortionScale: 0.55,
    fog: true,
  });

  water.rotation.x = -Math.PI / 2;
  water.position.set(0, -2.0, 0);
  water.name = 'obsidian-cavern-water';

  if (water.material.uniforms.size) {
    water.material.uniforms.size.value = 3.2;
  }

  return water;
}
