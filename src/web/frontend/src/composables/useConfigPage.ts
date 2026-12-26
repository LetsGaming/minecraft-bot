// The config.json editor page: the document, the schema form over it and the
// wiring between the editor's parts.
import { computed, onMounted, ref, type Ref } from "vue";
import { classifyField, derefNode, countNewSections, topLevelSectionKeys } from "../components/schema/schemaField";
import { isFeatureNew, commitSeenFeatures } from "./useSeenFeatures";
import { useConfig } from "./useConfig";
import { useConfigStatus } from "./useConfigStatus";
import { useSchemaForm } from "./useSchemaForm";
import { useConfigScope } from "./useConfigScope";
import { useConfigGroups } from "./useConfigGroups";
import { useConfigNavigation } from "./useConfigNavigation";
import { useConfigRoute, type ConfigRoute, type ConfigRoutePatch } from "./useConfigRoute";
import { useConfigEditorView } from "./useConfigEditorView";
import { t } from "../i18n";

/** Per-guild settings are edited on the Guilds page; Raw JSON still carries them. */
const GUILD_OWNED_KEYS = new Set(["guilds"]);

type Config = ReturnType<typeof useConfig>;

function useTopLevelSchema(config: Config) {
  const { schema, model } = config;
  const topLevelProps = computed<Record<string, unknown>>(() => {
    const all = derefNode(schema.value, schema.value?.definitions).properties ?? {};
    return Object.fromEntries(Object.entries(all).filter(([key]) => !GUILD_OWNED_KEYS.has(key)));
  });

  function isObjectKey(key: string): boolean {
    const defs = schema.value?.definitions;
    return classifyField(derefNode(topLevelProps.value[key], defs), defs) === "object";
  }

  // Feature sections the schema defines that this config has never set.
  const newFeatureCount = computed(() => {
    if (!schema.value || !model.value) return 0;
    return countNewSections(topLevelProps.value, model.value, schema.value.definitions, isFeatureNew);
  });
  return { topLevelProps, isObjectKey, newFeatureCount };
}

function useConfigForm(
  config: Config,
  topLevelProps: Ref<Record<string, unknown>>,
  guildName: ReturnType<typeof useConfigScope>["guildName"],
  query: Ref<string>,
  showAll: Ref<boolean>,
) {
  return useSchemaForm({
    props: () => topLevelProps.value,
    definitions: () => config.schema.value?.definitions,
    draft: () => config.model.value,
    baseline: () => config.baseline.value,
    serverErrors: () => config.fieldErrors.value,
    conflicts: () => config.conflicts.value,
    query: () => query.value,
    locked: () => config.saving.value,
    showAll: () => showAll.value,
    entryLabel: (mapName, key) => (mapName === "guilds" ? guildName(key) : undefined),
    idPrefix: "cfg",
  });
}

function useSaveActions(config: Config, reviewOpen: Ref<boolean>, refreshStatus: () => unknown) {
  async function onSave(): Promise<void> {
    if (await config.save()) void refreshStatus();
  }
  return {
    onSave,
    async onReviewSave(): Promise<void> {
      reviewOpen.value = false;
      await onSave();
    },
    async reload(): Promise<void> {
      await config.load();
    },
  };
}

/** The setting groups and the ways to move between them. */
function useConfigSections(
  config: Config,
  form: ReturnType<typeof useSchemaForm>,
  topLevelProps: Ref<Record<string, unknown>>,
  currentGroup: Ref<string>,
  query: Ref<string>,
) {
  const groupsApi = useConfigGroups({
    keys: () => Object.keys(topLevelProps.value),
    form,
    currentGroup,
    model: config.model,
    baseline: config.baseline,
  });
  const navigation = useConfigNavigation({
    form,
    groups: groupsApi.groups,
    currentGroup,
    query,
    rawMode: config.rawMode,
  });
  return { ...groupsApi, ...navigation };
}

/** Loads the document and what its pickers need, then settles the first group. */
function useConfigMount(
  config: Config,
  status: ReturnType<typeof useConfigStatus>,
  scope: ReturnType<typeof useConfigScope>,
  route: ReturnType<typeof useConfigRoute>,
  openFirstGroup: () => void,
  topLevelProps: Ref<Record<string, unknown>>,
): void {
  onMounted(async () => {
    status.start();
    await Promise.all([config.load(), scope.refsApi.loadServers(), scope.loadGuildNames()]);
    route.applyRouteMode();
    openFirstGroup();
    // With the schema loaded, mark its feature keys seen so a later visit only
    // flags genuinely new additions (this session's badges are held by the
    // frozen snapshot in useSeenFeatures).
    if (config.schema.value) {
      commitSeenFeatures(topLevelSectionKeys(topLevelProps.value, config.schema.value.definitions));
    }
  });
}

export function useConfigPage(props: ConfigRoute, update: (patch: ConfigRoutePatch) => void) {
  const scope = useConfigScope();
  const config = useConfig();
  const status = useConfigStatus();
  const query = ref(props.q);
  const { topLevelProps, isObjectKey, newFeatureCount } = useTopLevelSchema(config);
  const showAll = ref(false);
  const form = useConfigForm(config, topLevelProps, scope.guildName, query, showAll);
  const reviewOpen = ref(false);
  const currentGroup = ref("");
  const viewTabs = computed(() => [
    { id: "form", label: t("config.tabForm"), disabled: config.schemaFailed.value },
    { id: "raw", label: t("config.tabRaw") },
  ]);
  const sections = useConfigSections(config, form, topLevelProps, currentGroup, query);
  const chrome = useConfigEditorView(config, form, status.status);
  const route = useConfigRoute(props, update, config, query);
  const openFirstGroup = () => (currentGroup.value = sections.groups.value[0]?.id ?? "");
  useConfigMount(config, status, scope, route, openFirstGroup, topLevelProps);

  return {
    ...config,
    ...sections,
    ...chrome,
    ...route,
    ...useSaveActions(config, reviewOpen, status.refresh),
    applyStatus: status.status,
    applyView: status.view,
    statusForbidden: status.forbidden,
    filter: form.filter,
    query,
    showAll,
    topLevelProps,
    isObjectKey,
    newFeatureCount,
    reviewOpen,
    currentGroup,
    viewTabs,
  };
}
