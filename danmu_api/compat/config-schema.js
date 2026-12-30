// Only expose the UI fields. In particular, defaults (including credentials) are private.
// Input type follows the legacy parser, not the HTML widget. ASS options are numeric
// controls but their runtime values have always been strings.
export function resolveSettings(env, definitions) {
  const envVarConfig = {};
  const settings = {};
  for (const [key, { initial, normalize, ...meta }] of Object.entries(definitions)) {
    envVarConfig[key] = meta;
    if (initial === undefined) continue; // complex parser owned by Envs
    let value = env.get(key, initial, typeof initial, meta.sensitive === true);
    switch (normalize) {
      case undefined: break;
      case 'lower': value = value.toLowerCase(); break;
      case 'choice': {
        const choice = value.trim().toLowerCase();
        value = meta.options.includes(choice) ? choice : initial;
        break;
      }
      case 'max': value = Math.min(value, meta.max); break;
      case 'bounded': value = Math.min(meta.max, Math.max(meta.min, value)); break;
      case 'budget': value = Math.min(meta.max, Math.max(meta.min, value || initial)); break;
      default: throw new Error('Invalid normalization rule for ' + key);
    }
    settings[meta.accessor] = value;
  }
  return { envVarConfig, settings };
}
