/** Writing the picked guild's block, guarded by the token of its seed read. */
import { computed, ref, type ComputedRef, type Ref } from "vue";
import { apiSend, isConflict, validationErrors } from "../api";
import { t } from "../i18n";
import { errorMessage } from "../utils/errorMessage";
import { buildGuildBlock } from "../utils/guildSetupModel";
import { useNotify } from "./useNotify";
import type { GuildSeed } from "./useGuildSeed";

export function useGuildWrite(
  guildId: Ref<string>,
  guilds: ComputedRef<{ id: string; name: string }[]>,
  seed: GuildSeed,
) {
  const notify = useNotify();
  const writing = ref(false);
  const writeError = ref("");
  const canWrite = computed(() => seed.seeded.value && !seed.seeding.value && !writing.value);

  /** Write this guild's block. Returns true on success (caller emits). */
  async function write(): Promise<boolean> {
    if (!canWrite.value) {
      writeError.value = t("wizard.notSeeded");
      return false;
    }
    writing.value = true;
    writeError.value = "";
    try {
      await apiSend("PUT", `/api/guilds/${encodeURIComponent(guildId.value)}/config`, {
        baseHash: seed.token.hash,
        guildConfig: buildGuildBlock(seed.existingGuildBlock.value, seed.model.value, seed.defaultServer.value),
      });
      const name = guilds.value.find((g) => g.id === guildId.value)?.name ?? guildId.value;
      notify.ok(t("wizard.writtenToast"), t("wizard.writtenToastDetail", { name }));
      return true;
    } catch (err) {
      if (isConflict(err)) {
        seed.conflicted.value = true;
        writeError.value = t("wizard.conflict");
      } else {
        const list = validationErrors(err);
        writeError.value = list.length > 0 ? list.join("\n") : errorMessage(err);
      }
      return false;
    } finally {
      writing.value = false;
    }
  }

  return { writing, writeError, canWrite, write };
}
