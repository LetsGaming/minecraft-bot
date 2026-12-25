// Moving around the config editor: to a setting group, or to the first field
// with a problem.
import { nextTick, type Ref } from "vue";
import type { ConfigGroup } from "../components/schema/configGroups";
import type { useSchemaForm } from "./useSchemaForm";

interface NavigationSource {
  form: ReturnType<typeof useSchemaForm>;
  groups: Ref<ConfigGroup[]>;
  currentGroup: Ref<string>;
  query: Ref<string>;
  rawMode: Ref<boolean>;
}

function focusField(el: HTMLElement): void {
  el.scrollIntoView({ block: "center" });
  const target = el.matches("input, textarea, select, button, [tabindex]")
    ? el
    : el.querySelector<HTMLElement>("input, textarea, select, button");
  target?.focus({ preventScroll: true });
}

export function useConfigNavigation({ form, groups, currentGroup, query, rawMode }: NavigationSource) {
  const { filter, issues, reveal } = form;

  async function jumpToGroup(id: string): Promise<void> {
    currentGroup.value = id;
    await nextTick();
    const section = document.getElementById(`cfg-group-${id}`);
    section?.scrollIntoView({ block: "start" });
    section?.focus({ preventScroll: true });
  }

  async function goToFirstProblem(): Promise<void> {
    if (rawMode.value) {
      document.getElementById("cfg-raw")?.focus();
      return;
    }
    const first = issues.value[0];
    if (!first) return;
    if (!filter.value.isVisible(first.path)) query.value = "";
    const owner = groups.value.find((group) => group.keys.includes(first.path[0]!));
    if (owner) currentGroup.value = owner.id;
    reveal(first.path);
    await nextTick();
    const el = document.getElementById(form.context.idFor(first.path));
    if (!el) return;
    focusField(el);
  }

  return { jumpToGroup, goToFirstProblem };
}
