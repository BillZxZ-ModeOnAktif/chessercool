import { deserializeTemplates, type SerializedTemplateSet, type TemplateSet } from './classify';
import builtinJson from './templates.builtin.json';

let cached: TemplateSet | null = null;

/** Silhouette templates baked from the bundled cburnett piece set (see scripts/bake-templates.ts). */
export function builtinTemplates(): TemplateSet {
  if (!cached) cached = deserializeTemplates(builtinJson as unknown as SerializedTemplateSet, 'builtin');
  return cached;
}
