import { z } from 'zod';

const ratio = z.number().min(0).max(1);
const bbox = z.tuple([ratio, ratio, ratio, ratio]);
const scalar = z.union([z.string().max(1000), z.number(), z.boolean()]);
const subjectTypes = z.enum(['person', 'product', 'animal', 'food', 'vehicle', 'other']);

export const factRecordSchema = z.object({
  schema_version: z.literal(1),
  subjects: z.array(z.object({
    type: subjectTypes, bbox: bbox.nullable(), area_ratio: ratio.nullable(),
    attrs: z.object({
      pose: z.string().nullable().optional(),
      face_count: z.number().int().nonnegative().nullable().optional(),
      material: z.string().nullable().optional(),
      color: z.string().nullable().optional()
    })
  })).max(50),
  regions: z.object({
    sky: z.object({ present: z.boolean(), bbox: bbox.nullable(), overexposed_ratio: ratio.nullable(), cloud_ratio: ratio.nullable() }).nullable(),
    background: z.object({ complexity: ratio.nullable(), power_lines: z.boolean().nullable(), clutter_score: ratio.nullable() }).nullable(),
    face: z.object({ present: z.boolean(), bbox: bbox.nullable(), count: z.number().int().nonnegative().nullable() }).nullable()
  }),
  global: z.object({ underexposed: z.boolean().nullable(), ev_estimate: z.number().nullable(), color_cast: z.string().nullable() }),
  labels: z.array(z.string().max(100)).max(30),
  description: z.string().max(1000)
});
export type FactRecord = z.infer<typeof factRecordSchema>;

export const ruleFieldSchema = z.enum([
  'regions.sky.present', 'regions.sky.overexposed_ratio', 'regions.sky.cloud_ratio',
  'regions.background.complexity', 'regions.background.power_lines', 'regions.background.clutter_score',
  'regions.face.present', 'regions.face.count', 'global.underexposed', 'global.ev_estimate', 'global.color_cast'
]);
const comparator = z.enum(['==', '!=', '>', '>=', '<', '<=']);
type Comparison = z.infer<typeof comparator>;
type Field = z.infer<typeof ruleFieldSchema>;
export type ConditionExpr =
  | { op: 'cmp'; field: Field; cmp: Comparison; value: string | number | boolean }
  | { op: 'exists'; field: Field }
  | { op: 'region_match'; subject_type: z.infer<typeof subjectTypes>; min_area_ratio?: number | undefined }
  | { op: 'and' | 'or'; args: ConditionExpr[] }
  | { op: 'not'; arg: ConditionExpr };

export const conditionExprSchema: z.ZodType<ConditionExpr> = z.lazy(() => z.union([
  z.object({ op: z.literal('cmp'), field: ruleFieldSchema, cmp: comparator, value: scalar }).strict(),
  z.object({ op: z.literal('exists'), field: ruleFieldSchema }).strict(),
  z.object({ op: z.literal('region_match'), subject_type: subjectTypes, min_area_ratio: ratio.optional() }).strict(),
  z.object({ op: z.enum(['and', 'or']), args: z.array(conditionExprSchema).min(1).max(10) }).strict(),
  z.object({ op: z.literal('not'), arg: conditionExprSchema }).strict()
]));

export const ruleAspectRatioSchema = z.enum(['1:1', '3:2', '2:3', '16:9', '9:16', '4:3', '3:4']);
export type RuleAspectRatio = z.infer<typeof ruleAspectRatioSchema>;

const slotFactSource = z.union([
  ruleFieldSchema,
  z.string().regex(/^subjects\[[0-9]{1,2}\]\.(?:area_ratio|attrs\.(?:pose|face_count|material|color))$/u)
]);

export const templateRuleActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('append_instruction'), instruction: z.string().trim().min(1).max(4000) }).strict(),
  z.object({ type: z.literal('set_slot'), slot: z.string().trim().min(1).max(64), value: scalar.optional(), source: slotFactSource.optional() })
    .strict().refine((action) => (action.value === undefined) !== (action.source === undefined)),
  z.object({ type: z.literal('set_param'), target: z.literal('aspect_ratio'), value: ruleAspectRatioSchema }).strict(),
  z.object({ type: z.literal('select_variant'), variant: z.string().trim().min(1).max(80) }).strict(),
  z.object({ type: z.literal('exclude_region'), subject_type: subjectTypes }).strict(),
  z.object({ type: z.enum(['skip', 'needs_review']) }).strict()
]);
export type TemplateRuleAction = z.infer<typeof templateRuleActionSchema>;

export const compiledRuleActionsSchema = z.object({
  condition: conditionExprSchema, actions: z.array(templateRuleActionSchema).min(1).max(16)
}).strict();

export const compiledTemplateRuleSchema = z.union([
  compiledRuleActionsSchema,
  z.object({
    condition: conditionExprSchema,
    action: z.enum(['append_instruction', 'skip', 'needs_review']),
    instruction: z.string().trim().max(4000)
  }).strict().refine((value) => value.action !== 'append_instruction' || value.instruction.length > 0)
]);
export type CompiledTemplateRule = z.infer<typeof compiledTemplateRuleSchema>;

export const templateRuleSchema = z.object({
  priority: z.number().int().optional(),
  natural_language: z.string().trim().min(1).max(2000),
  compile_status: z.enum(['draft', 'compiled', 'invalid']).default('draft'),
  compiled_json: compiledTemplateRuleSchema.optional(),
  compile_source: z.enum(['model', 'builtin']).optional(),
  compile_error: z.string().max(500).optional()
}).strict();
export type TemplateRule = z.infer<typeof templateRuleSchema>;
