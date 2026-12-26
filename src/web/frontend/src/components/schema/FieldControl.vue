<template>
  <div v-if="secret" class="sf-secret">
    <InputText
      :id="id"
      :type="revealed ? 'text' : 'password'"
      :model-value="secretInput"
      :placeholder="secretWasSet ? t('field.secretSet') : t('field.secretUnset')"
      autocomplete="new-password"
      spellcheck="false"
      :aria-describedby="describedBy"
      :disabled="locked"
      :invalid="invalid"
      @update:model-value="emit('secret', $event ?? '')"
    />
    <Button
      :label="revealed ? t('field.hideSecret') : t('field.showSecret')"
      :aria-label="revealed ? t('field.hideSecretFor', { name: label }) : t('field.showSecretFor', { name: label })"
      :aria-pressed="revealed ? 'true' : 'false'"
      severity="secondary"
      outlined
      class="sf-reveal"
      :disabled="!secretInput"
      @click="emit('reveal')"
    />
  </div>
  <ToggleSwitch
    v-else-if="kind === 'boolean'"
    :model-value="modelValue === true"
    :input-id="id"
    :disabled="locked"
    :pt="{ input: { 'aria-describedby': describedBy } }"
    @update:model-value="emit('update', $event)"
  />
  <Select
    v-else-if="kind === 'enum'"
    :model-value="modelValue ?? null"
    :options="enumOptions"
    option-label="label"
    option-value="value"
    show-clear
    :placeholder="unsetPlaceholder"
    :label-id="id"
    :aria-labelledby="labelId"
    :disabled="locked"
    :invalid="invalid"
    :pt="{ label: { 'aria-describedby': describedBy } }"
    @update:model-value="emit('update', $event ?? undefined)"
  />
  <Select
    v-else-if="refControl && !refControl.multi"
    :model-value="modelValue ?? null"
    :options="refControl.options"
    option-label="label"
    option-value="id"
    show-clear
    filter
    :placeholder="unsetPlaceholder"
    :label-id="id"
    :aria-labelledby="labelId"
    :disabled="locked"
    :invalid="invalid"
    :pt="{ label: { 'aria-describedby': describedBy } }"
    @update:model-value="emit('update', $event ?? undefined)"
  />
  <MultiSelect
    v-else-if="refControl && refControl.multi"
    :model-value="arrayModel"
    :options="refControl.options"
    option-label="label"
    option-value="id"
    display="chip"
    filter
    :placeholder="unsetPlaceholder"
    :input-id="id"
    :aria-labelledby="labelId"
    :disabled="locked"
    :invalid="invalid"
    @update:model-value="emitArray($event)"
  />
  <InputText
    v-else-if="kind === 'string'"
    :id="id"
    :model-value="(modelValue as string) ?? ''"
    :placeholder="unsetPlaceholder"
    :aria-describedby="describedBy"
    :disabled="locked"
    :invalid="invalid"
    @update:model-value="onScalarInput($event ?? '')"
  />
  <InputNumber
  :locale="UI_LOCALE"
    v-else-if="kind === 'number'"
    :model-value="(modelValue as number) ?? null"
    :placeholder="unsetPlaceholder"
    :input-id="id"
    :use-grouping="false"
    :max-fraction-digits="6"
    :disabled="locked"
    :invalid="invalid"
    :pt="{ pcInputText: { root: { 'aria-describedby': describedBy } } }"
    @update:model-value="emit('update', $event ?? undefined)"
  />
  <MultiSelect
    v-else-if="kind === 'multiselect'"
    :model-value="arrayModel"
    :options="arrayEnumOptions"
    option-label="label"
    option-value="value"
    display="chip"
    filter
    :placeholder="unsetPlaceholder"
    :input-id="id"
    :aria-labelledby="labelId"
    :disabled="locked"
    :invalid="invalid"
    @update:model-value="emitArray($event)"
  />
  <ChipsInput
    v-else-if="kind === 'chips'"
    :model-value="arrayModel.map(String)"
    separator=","
    :input-id="id"
    :describedby="describedBy"
    :labelledby="labelId"
    :disabled="locked"
    :invalid="invalid"
    @update:model-value="emitArray($event)"
  />
  <ChipsInput
    v-else-if="kind === 'numberList'"
    :model-value="arrayModel.map(String)"
    separator=","
    :input-id="id"
    :describedby="describedBy"
    :labelledby="labelId"
    :disabled="locked"
    :invalid="invalid"
    @update:model-value="emitNumberArray($event)"
  />
  <Textarea
    v-else
    :id="id"
    :model-value="jsonText"
    spellcheck="false"
    auto-resize
    class="sf-json"
    :aria-describedby="describedBy"
    :disabled="locked"
    :invalid="invalid || !!jsonError"
    @update:model-value="emit('json', $event)"
  />
  <span v-if="jsonError" class="sf-error">{{ jsonError }}</span>
  <span v-if="refFallbackNote" class="sf-note">{{ refFallbackNote }}</span>
</template>

<script setup lang="ts">
// The input of one config value, picked by the value's kind. The field that
// holds it owns the value and the state that outlives a filtered-out row.
import { computed, inject } from "vue";
import InputText from "primevue/inputtext";
import InputNumber from "primevue/inputnumber";
import Select from "primevue/select";
import MultiSelect from "primevue/multiselect";
import ToggleSwitch from "primevue/toggleswitch";
import Textarea from "primevue/textarea";
import Button from "primevue/button";
import ChipsInput from "../ui/ChipsInput.vue";
import {
  arrayEnumOptions as arrayEnumOptionsFor,
  type JsonSchemaNode,
  type Definitions,
} from "./schemaField.js";
import { shortValue } from "./shortValue.js";
import { useRefControl } from "../../composables/useRefControl.js";
import { SECRET_PLACEHOLDER } from "@mcbot/schema";
import { SchemaRefsKey } from "../../composables/useSchemaRefs.js";
import { t, UI_LOCALE } from "../../i18n.js";

const props = defineProps<{
  id: string;
  labelId: string;
  describedBy?: string;
  invalid: boolean;
  name: string;
  label: string;
  kind: string;
  node: JsonSchemaNode;
  definitions?: Definitions;
  modelValue?: unknown;
  locked: boolean;
  secret: boolean;
  secretWasSet: boolean;
  revealed: boolean;
  jsonError: string;
}>();
const emit = defineEmits<{
  update: [value: unknown];
  secret: [raw: string];
  reveal: [];
  json: [raw: string];
}>();

const schemaRefs = inject(SchemaRefsKey, undefined);
const { refControl, refFallbackNote } = useRefControl(props, schemaRefs);

const secretInput = computed(() =>
  typeof props.modelValue === "string" && props.modelValue !== SECRET_PLACEHOLDER ? props.modelValue : "",
);
const enumOptions = computed(() => (props.node.enum ?? []).map((v) => ({ value: v, label: String(v) })));
const arrayEnumOptions = computed(() => arrayEnumOptionsFor(props.node, props.definitions));
/** What an empty control tells the admin: the default that applies, or that nothing is set. */
const unsetPlaceholder = computed(() =>
  props.node.default === undefined
    ? t("field.unsetChoice")
    : t("field.defaultChoice", { value: shortValue(props.node.default) }),
);
// An "X or X[]" union may hold a single value (ServerScope "smp"); show it as a one-item list.
const arrayModel = computed<unknown[]>(() => {
  const v = props.modelValue;
  if (Array.isArray(v)) return v;
  return v === undefined || v === null ? [] : [v];
});
const jsonText = computed(() =>
  props.modelValue === undefined ? "" : JSON.stringify(props.modelValue, null, 2),
);

function emitArray(value: unknown): void {
  // An empty selection unsets the key, like the scalar and object fields.
  const arr = Array.isArray(value) ? value : [];
  emit("update", arr.length > 0 ? arr : undefined);
}
function emitNumberArray(value: unknown): void {
  // Chips come back as strings; coerce to numbers and drop non-numeric.
  const arr = (Array.isArray(value) ? value : [])
    .map((x) => Number(x))
    .filter((n) => !Number.isNaN(n));
  emit("update", arr.length > 0 ? arr : undefined);
}
function onScalarInput(raw: string): void {
  emit("update", raw === "" ? undefined : raw);
}
</script>

<style scoped>
.sf-secret { display: flex; gap: var(--space-2); min-width: 0; }
.sf-secret :deep(.p-inputtext) { flex: 1 1 auto; min-width: 0; }
.sf-reveal { flex: none; }
.sf-json { font-family: var(--font-mono); font-size: var(--text-sm); width: 100%; }
.sf-error { color: var(--danger); font-size: var(--text-sm); margin: 0; }
.sf-note { color: var(--text-dim); font-size: var(--text-xs); }
</style>
