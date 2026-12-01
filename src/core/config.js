/**
 * Central tuning + quality configuration.
 * Subsystems read from here rather than hardcoding magic numbers, so the
 * quality scaler and the capture harness can drive everything from one place.
 */

export const PHYSICS_HZ = 120;
export const FIXED_DT = 1 / PHYSICS_HZ;
/** Never simulate more than this many physics steps in one frame (spiral-of-death guard). */
export const MAX_SUBSTEPS = 8;

/** Real-world units are metres, seconds, kilograms. */
export const UNITS = {
  gravity: -9.81 * 2.1, // Games use exaggerated gravity; CoD-like feel.
  playerHeight: 1.78,
  playerCrouchHeight: 1.12,
  playerRadius: 0.32,
  eyeOffset: 0.12, // below top of capsule
};

export const QUALITY_PRESETS = {
  // Below the floor: quarter-resolution internal buffer, the smallest textures
  // the forge makes, a token particle budget and a 1v1 duel (one AI enemy).
  superhyperultralow: {
    renderScale: 0.25,
    maxPixelRatio: 1,
    shadows: false,
    shadowMapSize: 512,
    cascades: 1,
    shadowDistance: 20,
    prepass: true,
    taa: false,
    gtao: false,
    ssr: false,
    volumetrics: false,
    motionBlur: false,
    bloom: false,
    anisotropy: 1,
    particleBudget: 150,
    decalBudget: 8,
    teamSize: 1,
    // low-poly render geometry (src/core/lod.js): prop cell = fraction of the
    // prop's size, world/view cells in metres
    geoLod: { prop: 0.16, world: 0.12, view: 0.008 },
    worldLights: false, // no lamp/bulb point lights (see src/world _addLights)
    fxLights: 2,
  },
  // The floor. Everything `potato` drops, plus: a third-resolution internal
  // buffer, smaller textures, half of potato's particles and 2v2.
  // (A shorter far plane was tried and breaks the sky/ground composite, which
  // reconstructs depth against the engine's 1200 m far plane.)
  ultralow: {
    renderScale: 0.35,
    maxPixelRatio: 1,
    shadows: false,
    shadowMapSize: 512,
    cascades: 1,
    shadowDistance: 20,
    // The depth/normal prepass stays ON: the sky/fog composite and the ground
    // shading read it, and without it the whole street floor renders as fog.
    prepass: true,
    taa: false,
    gtao: false,
    ssr: false,
    volumetrics: false,
    motionBlur: false,
    bloom: false,
    anisotropy: 1,
    particleBudget: 300,
    decalBudget: 16,
    teamSize: 2,
    geoLod: { prop: 0.11, world: 0.07, view: 0.005 },
    worldLights: false,
    fxLights: 2,
  },
  // Below `low`, for 4-thread / 4 GB laptops (Celeron N5100 Chromebooks).
  // Same world, same assets: what goes is per-frame GPU work — half-res
  // internal buffer at 1x pixel ratio, no sun shadow pass, no bloom, no
  // parallax — plus 3v3 instead of 4v4 so there are fewer skinned
  // soldiers to animate.
  potato: {
    renderScale: 0.5,
    maxPixelRatio: 1,
    shadows: false,
    shadowMapSize: 512,
    cascades: 1,
    shadowDistance: 25,
    // The depth/normal prepass stays ON: the sky/fog composite and the ground
    // shading read it, and without it the whole street floor renders as fog.
    prepass: true,
    taa: false,
    gtao: false,
    ssr: false,
    volumetrics: false,
    motionBlur: false,
    bloom: false,
    anisotropy: 2,
    particleBudget: 600,
    decalBudget: 32,
    teamSize: 3,
  },
  low: {
    renderScale: 0.72,
    shadowMapSize: 1024,
    cascades: 3,
    shadowDistance: 60,
    taa: false,
    gtao: false,
    ssr: false,
    volumetrics: false,
    motionBlur: false,
    bloom: true,
    anisotropy: 4,
    particleBudget: 2000,
    decalBudget: 64,
  },
  medium: {
    renderScale: 0.85,
    shadowMapSize: 2048,
    cascades: 3,
    shadowDistance: 90,
    taa: true,
    gtao: true,
    ssr: false,
    volumetrics: true,
    motionBlur: true,
    bloom: true,
    anisotropy: 8,
    particleBudget: 6000,
    decalBudget: 128,
  },
  high: {
    renderScale: 1.0,
    shadowMapSize: 2048,
    cascades: 4,
    shadowDistance: 140,
    taa: true,
    gtao: true,
    ssr: true,
    volumetrics: true,
    motionBlur: true,
    bloom: true,
    anisotropy: 16,
    particleBudget: 12000,
    decalBudget: 256,
  },
  ultra: {
    renderScale: 1.0,
    shadowMapSize: 4096,
    cascades: 4,
    shadowDistance: 200,
    taa: true,
    gtao: true,
    ssr: true,
    volumetrics: true,
    motionBlur: true,
    bloom: true,
    anisotropy: 16,
    particleBudget: 24000,
    decalBudget: 512,
  },
};

export const DEFAULTS = {
  quality: 'ultra',
  fov: 80, // horizontal-ish vertical FOV, CoD default feel
  adsFovScale: 0.72,
  sensitivity: 0.0022,
  adsSensScale: 0.65,
  invertY: false,
  exposure: 1.0,
  /** Capture mode disables anything nondeterministic so screenshots are stable. */
  deterministic: false,
  /** 'tdm' = team deathmatch (src/mode). Anything else = the original free-roam garrison. */
  mode: 'tdm',
};

export function createConfig(overrides = {}) {
  const cfg = { ...DEFAULTS, ...overrides };
  cfg.q = { ...QUALITY_PRESETS[cfg.quality] };
  cfg.setQuality = (name) => {
    if (!QUALITY_PRESETS[name]) throw new Error(`unknown quality preset "${name}"`);
    cfg.quality = name;
    Object.assign(cfg.q, QUALITY_PRESETS[name]);
  };
  return cfg;
}
