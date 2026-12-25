<template>
  <template v-if="visible">
    <!-- One control: a FieldRow with label, key line, help, error and the old value. -->
    <FieldRow
      v-if="isLeaf"
      :id="fieldId"
      :label="label"
      :key-path="keyText"
      :help="help"
      :effect="text.effect"
      :dirty="dirty"
      :conflict="conflict"
      :error="error"
    >
      <template #tags>
        <span v-if="secret" class="sf-tag sf-tag-secret">{{ t("field.secret") }}</span>
        <span v-if="conflict" class="sf-tag sf-tag-conflict">{{ t("field.conflict") }}</span>
      </template>
      <template #default="{ id, labelId, describedBy, invalid }">
        <FieldControl
          :id="id"
          :label-id="labelId"
          :described-by="describedBy"
          :invalid="invalid"
          :name="name"
          :label="label"
          :kind="kind"
          :node="node"
          :definitions="definitions"
          :model-value="modelValue"
          :locked="locked"
          :secret="secret"
          :secret-was-set="secretWasSet"
          :revealed="revealed"
          :json-error="jsonError"
          @update="emitValue($event)"
          @secret="onSecretInput($event)"
          @reveal="revealed = !revealed"
          @json="onJsonInput($event)"
        />
      </template>
      <template #meta>
        <span v-if="dirty" class="sf-was">
          <template v-if="!secret">{{ t("field.was") }} <s>{{ shownBaseline }}</s></template>
          <button type="button" class="sf-reset" :disabled="locked" @click="reset">{{ t("field.reset") }}</button>
        </span>
        <span v-if="defaultText" class="sf-meta">{{ defaultText }}</span>
      </template>
    </FieldRow>

    <!-- An object the editor already titles (a group with one section): its fields, no header. -->
    <div v-else-if="kind === 'object' && bare" class="sf-bare">
      <p v-if="error" class="sf-error sf-pad" role="alert">{{ error }}</p>
      <div v-for="(childSchema, key) in objectProps" v-show="childShown(String(key))" :key="key">
        <SchemaField
          :name="String(key)"
          :schema="childSchema"
          :definitions="definitions"
          :path="path"
          :key-path="[...keyPath, String(key)]"
          :model-value="objectValue[key]"
          @update:model-value="setChild(String(key), $event)"
        />
      </div>
      <button v-if="showRest" type="button" class="rest-toggle" :aria-expanded="restOpen" @click="restOpen = !restOpen">
        <i :class="['pi', restOpen ? 'pi-chevron-down' : 'pi-chevron-right']" aria-hidden="true" />
        {{ restOpen ? t("config.restHide") : t("config.restShow", { count: hiddenChildCount }) }}
      </button>
    </div>

    <!-- An object: a collapsible section. Its chip says On, Off, Configured or
         Unset so it reads without opening; New flags a feature never set. -->
    <section
      v-else-if="kind === 'object'"
      :id="fieldId || undefined"
      :class="['section', 'depth-' + depthClass, { open, 'has-error': !!error || problemInside, dirty: dirtyInside }]"
    >
      <div class="section-head-wrap">
        <button
          type="button"
          class="section-head"
          :aria-expanded="open ? 'true' : 'false'"
          @click="expanded = !open"
        >
          <i class="pi section-caret" :class="open ? 'pi-chevron-down' : 'pi-chevron-right'" aria-hidden="true" />
          <span v-if="error || problemInside" class="sf-dot is-invalid" aria-hidden="true" />
          <span v-else-if="dirtyInside" class="sf-dot" aria-hidden="true" />
          <span class="section-meta">
            <span class="stitle-row">
              <span v-if="path.length" class="scrumb">{{ path.join(" › ") }} ›</span>
              <span class="stitle">{{ label }}</span>
              <span v-if="showNew" class="badge-new">{{ t("field.new") }}</span>
            </span>
            <code v-if="keyText" class="section-key">{{ keyText }}</code>
            <span v-if="text.description" class="section-desc">{{ text.description }}</span>
          </span>
          <span :class="['sf-chip', 'sf-chip-' + sectionInfo.chip]">{{ chipLabel }}</span>
        </button>
        <button
          type="button"
          :class="['json-toggle', { on: jsonMode }]"
          :aria-label="jsonMode ? t('field.backToForm', { name: label }) : t('field.editAsJson', { name: label })"
          :aria-pressed="jsonMode ? 'true' : 'false'"
          :title="jsonMode ? t('field.backToForm', { name: label }) : t('field.editAsJson', { name: label })"
          :disabled="locked"
          @click.stop="toggleJson"
        >
          <i class="pi" :class="jsonMode ? 'pi-list' : 'pi-code'" aria-hidden="true" />
        </button>
      </div>
      <p v-if="error" class="sf-error sf-pad" role="alert">{{ error }}</p>

      <div v-if="open" class="section-body">
        <template v-if="jsonMode">
          <label class="sr-only" :for="`${fieldId || name}-json`">{{ t("field.jsonOf", { name: label }) }}</label>
          <Textarea
            :id="`${fieldId || name}-json`"
            :model-value="jsonText"
            spellcheck="false"
            auto-resize
            class="sf-json"
            :disabled="locked"
            @update:model-value="onJsonInput($event)"
          />
          <span v-if="jsonError" class="sf-error">{{ jsonError }}</span>
        </template>
        <template v-else>
          <div v-for="(childSchema, key) in objectProps" v-show="childShown(String(key))" :key="key">
            <SchemaField
              :name="String(key)"
              :schema="childSchema"
              :definitions="definitions"
              :path="[...path, label]"
              :key-path="[...keyPath, String(key)]"
              :model-value="objectValue[key]"
              @update:model-value="setChild(String(key), $event)"
            />
          </div>
          <button v-if="showRest" type="button" class="rest-toggle" :aria-expanded="restOpen" @click="restOpen = !restOpen">
            <i :class="['pi', restOpen ? 'pi-chevron-down' : 'pi-chevron-right']" aria-hidden="true" />
            {{ restOpen ? t("config.restHide") : t("config.restShow", { count: hiddenChildCount }) }}
          </button>
        </template>
      </div>
    </section>

    <MapField
      v-else-if="kind === 'map'"
      :name="name"
      :label="label"
      :schema="node"
      :definitions="definitions"
      :path="path"
      :key-path="keyPath"
      :model-value="modelValue"
      @update:model-value="emitValue($event)"
    />

    <ArrayField
      v-else-if="kind === 'array'"
      :name="name"
      :label="label"
      :schema="node"
      :definitions="definitions"
      :path="[...path, label]"
      :key-path="keyPath"
      :model-value="modelValue"
      @update:model-value="emitValue($event)"
    />
  </template>
</template>

<script lang="ts">
import { defineComponent, inject, type PropType } from "vue";
import { SECRET_PLACEHOLDER } from "@mcbot/schema";
import { errorMessage } from "../../utils/errorMessage";
import { isRecord } from "../../utils/isRecord";
import Textarea from "primevue/textarea";
import FieldControl from "./FieldControl.vue";
import MapField from "./MapField.vue";
import ArrayField from "./ArrayField.vue";
import FieldRow from "../ui/FieldRow.vue";
import {
  derefNode,
  classifyField,
  sectionState as computeSectionState,
  humanizeKey,
  type SectionState,
  type JsonSchemaNode,
  type Definitions,
} from "./schemaField.js";
import { anyValueProp } from "./anyValueProp.js";
import { fieldText, sameValue } from "./formIndex.js";
import { isFeatureNew } from "../../composables/useSeenFeatures.js";
import { SchemaFormKey } from "../../composables/useSchemaForm.js";
import { childIsSet, childSaved } from "./childFields.js";
import { shortValue } from "./shortValue.js";
import { t } from "../../i18n.js";

export default defineComponent({
  name: "SchemaField",
  components: { Textarea, FieldControl, MapField, ArrayField, FieldRow },
  props: {
    name: { type: String, required: true },
    schema: { type: Object as PropType<unknown>, required: true },
    modelValue: anyValueProp,
    /** The schema's `definitions`, threaded down so `$ref`s resolve at every depth. */
    definitions: {
      type: Object as PropType<Definitions>,
      required: false,
      default: undefined,
    },
    /** Ancestor section titles, for the header breadcrumb. */
    path: {
      type: Array as PropType<string[]>,
      required: false,
      default: () => [],
    },
    /** Real config keys from the document root; ties the field to the editor's filter, errors and saved values. */
    keyPath: {
      type: Array as PropType<string[]>,
      required: false,
      default: () => [],
    },
    /** Display name; defaults to the schema title, then the humanised key. */
    labelText: { type: String, default: "" },
    /** Render an object's fields without its own section header. */
    bare: { type: Boolean, default: false },
  },
  emits: ["update:model-value"],
  setup() {
    return {
      form: inject(SchemaFormKey, undefined),
      t,
    };
  },
  data() {
    return { jsonError: "", expanded: false, jsonMode: false, revealed: false, restOpen: false };
  },
  computed: {
    node(): JsonSchemaNode {
      return derefNode(this.schema, this.definitions);
    },
    text(): { title?: string; description: string; effect: string } {
      return fieldText(this.schema, this.definitions);
    },
    label(): string {
      return this.labelText || this.text.title || humanizeKey(this.name);
    },
    keyText(): string {
      return this.keyPath.join(".");
    },
    kind(): string {
      return classifyField(this.node, this.definitions);
    },
    isLeaf(): boolean {
      return this.kind !== "object" && this.kind !== "map" && this.kind !== "array";
    },
    visible(): boolean {
      return !this.form || this.keyPath.length === 0 || this.form.isVisible(this.keyPath);
    },
    locked(): boolean {
      return this.form?.locked() ?? false;
    },
    fieldId(): string {
      return this.form && this.keyPath.length ? this.form.idFor(this.keyPath) : "";
    },
    error(): string {
      return this.form && this.keyPath.length ? this.form.errorFor(this.keyPath) : "";
    },
    conflict(): boolean {
      return !!this.form && this.keyPath.length > 0 && this.form.conflictAt(this.keyPath);
    },
    baseline(): { known: boolean; value: unknown } {
      return this.form && this.keyPath.length
        ? this.form.baselineAt(this.keyPath)
        : { known: false, value: undefined };
    },
    dirty(): boolean {
      return this.baseline.known && !sameValue(this.modelValue, this.baseline.value);
    },
    shownBaseline(): string {
      return shortValue(this.baseline.value);
    },
    defaultText(): string {
      return this.node.default === undefined ? "" : t("field.default", { value: shortValue(this.node.default) });
    },
    secret(): boolean {
      return !!this.form && this.keyPath.length > 0 && this.form.isSecret(this.keyPath);
    },
    secretWasSet(): boolean {
      const before = this.baseline.known ? this.baseline.value : this.modelValue;
      return before === SECRET_PLACEHOLDER;
    },
    help(): string {
      return this.secret ? [this.text.description, t("field.secretHelp")].filter(Boolean).join(" ") : this.text.description;
    },
    objectProps(): Record<string, unknown> {
      return this.node.properties ?? {};
    },
    sectionInfo(): SectionState {
      return computeSectionState(this.schema, this.modelValue, this.definitions);
    },
    // New is a top-level, first-seen concept: an unset sub-object three levels
    // deep is not "new", and an unset feature the user has already seen is just
    // Unset, not New (see useSeenFeatures).
    showNew(): boolean {
      return this.path.length === 0 && this.sectionInfo.isNew && isFeatureNew(this.name);
    },
    chipLabel(): string {
      return {
        on: t("field.chipOn"),
        off: t("field.chipOff"),
        configured: t("field.chipConfigured"),
        unset: t("field.chipUnset"),
      }[this.sectionInfo.chip];
    },
    problemInside(): boolean {
      return !!this.form && this.keyPath.length > 0 && this.form.hasProblemUnder(this.keyPath);
    },
    dirtyInside(): boolean {
      return this.baseline.known && !sameValue(this.modelValue, this.baseline.value);
    },
    /** A section opens on its own while filtering, around a problem, or when the editor jumps into it. */
    open(): boolean {
      if (this.expanded) return true;
      if (!this.form || this.keyPath.length === 0) return false;
      return this.form.filtering() || this.problemInside || this.form.isRevealed(this.keyPath);
    },
    // Depth drives the header's weight: top-level features read louder than a sub-object three in.
    depthClass(): number {
      return Math.min(this.path.length, 2);
    },
    objectValue(): Record<string, unknown> {
      return isRecord(this.modelValue) ? this.modelValue : {};
    },
    /** True while the saved object has a child, so a section with nothing saved still opens in full. */
    baselineHasChild(): boolean {
      if (!this.form) return true;
      return Object.keys(this.objectProps).some((key) => childSaved(this.form, [...this.keyPath, key]));
    },
    hiddenChildCount(): number {
      return Object.keys(this.objectProps).filter((key) => !this.isChildSet(key)).length;
    },
    showRest(): boolean {
      if (!this.form || this.form.showAll() || this.form.filtering() || !this.baselineHasChild) return false;
      return this.hiddenChildCount > 0;
    },
    jsonText(): string {
      return this.modelValue === undefined ? "" : JSON.stringify(this.modelValue, null, 2);
    },
  },
  methods: {
    emitValue(value: unknown) {
      this.$emit("update:model-value", value);
    },
    /** An emptied secret keeps the stored one (the placeholder tells the server so). */
    onSecretInput(raw: string) {
      if (raw !== "") this.emitValue(raw);
      else this.emitValue(this.secretWasSet ? SECRET_PLACEHOLDER : undefined);
    },
    reset() {
      const value = this.baseline.value;
      this.emitValue(value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
    },
    setChild(key: string, value: unknown) {
      const next = { ...this.objectValue };
      if (value === undefined) delete next[key];
      else next[key] = value;
      this.emitValue(Object.keys(next).length > 0 ? next : undefined);
    },
    toggleJson() {
      this.jsonMode = !this.jsonMode;
      if (this.jsonMode) this.expanded = true;
    },
    isChildSet(key: string): boolean {
      return childIsSet(this.form, [...this.keyPath, key], this.objectValue[key]);
    },
    childShown(key: string): boolean {
      if (!this.form || this.form.showAll() || this.form.filtering() || this.restOpen) return true;
      return !this.baselineHasChild || this.isChildSet(key);
    },
    onJsonInput(raw: string) {
      this.jsonError = "";
      if (raw.trim() === "") return this.emitValue(undefined);
      try {
        this.emitValue(JSON.parse(raw));
      } catch (err) {
        this.jsonError = t("field.invalidJson", { error: errorMessage(err) });
      }
    },
  },
});
</script>

<style scoped src="./restToggle.css"></style>

<style scoped src="./SchemaField.css"></style>
