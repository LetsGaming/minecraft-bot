// An ID field: the dropdown of names it offers, or why it is a text box.
import { computed } from "vue";
import { referenceKind, isReferenceField, type FieldKind } from "../components/schema/schemaField.js";
import type { RefOption, SchemaRefs } from "./useSchemaRefs.js";
import { t } from "../i18n.js";

interface RefField {
  name: string;
  kind: string;
}

type RefKind = NonNullable<ReturnType<typeof referenceKind>>;

/** Why the names of a channel or role field are missing. */
function missingNote(refKind: RefKind, status: SchemaRefs["status"] | undefined): string {
  const kind = t(refKind === "channel" ? "field.refChannels" : "field.refRoles");
  switch (status) {
    case "loading":
      return t("field.refLoading", { kind });
    case "unavailable":
      return t("field.refUnavailable", { kind });
    case "ready":
      return t("field.refNone", { kind });
    default:
      return "";
  }
}

export function useRefControl(field: RefField, refs: SchemaRefs | undefined) {
  // An ID reference with named options renders a dropdown of names; without
  // options it falls back to a text box (see refFallbackNote).
  const refControl = computed<{ multi: boolean; options: RefOption[] } | null>(() => {
    const rk = isReferenceField(field.name, field.kind as FieldKind);
    if (!rk || !refs) return null;
    const options = rk === "server" ? refs.servers : rk === "channel" ? refs.channels : refs.roles;
    if (!options || options.length === 0) return null;
    return { multi: field.kind === "chips", options };
  });
  /** Why an ID field is a text box: still loading, or the bot cannot list this guild's channels. */
  const refFallbackNote = computed(() => {
    const rk = referenceKind(field.name);
    if (!rk || rk === "server" || refControl.value) return "";
    return missingNote(rk, refs?.status);
  });
  return { refControl, refFallbackNote };
}
