/** The picked guild's current block, its concurrency token and the feature model filled from it. */
import { ref, type Ref } from "vue";
import { apiGet } from "../api";
import { errorMessage } from "../utils/errorMessage";
import { blankModel, seedModel, type FeatureModel } from "../utils/guildSetupModel";

function useSeedState() {
  const defaultServer = ref<string | null>(null);
  // Writing is only possible once the block and the token read with it are in hand.
  const seeding = ref(false);
  const seedError = ref("");
  const seeded = ref(false);
  const conflicted = ref(false);
  const token = { hash: "" };
  const model = ref<Record<string, FeatureModel>>(blankModel());
  const existingGuildBlock = ref<Record<string, unknown>>({});
  return { defaultServer, seeding, seedError, seeded, conflicted, token, model, existingGuildBlock };
}

export function useGuildSeed(guildId: Ref<string>) {
  const state = useSeedState();
  const { defaultServer, seeding, seedError, seeded, conflicted, token, model, existingGuildBlock } = state;

  function clearSeed(): void {
    defaultServer.value = null;
    model.value = blankModel();
    existingGuildBlock.value = {};
    seeded.value = false;
    seedError.value = "";
    token.hash = "";
    conflicted.value = false;
  }

  /**
   * Read the guild's current block and its concurrency token. Failure is
   * surfaced (`seedError`) and leaves writing blocked: carrying on from an
   * empty base would overwrite whatever the guild already has configured.
   */
  async function seedFromExisting(): Promise<boolean> {
    const id = guildId.value;
    seeding.value = true;
    seedError.value = "";
    seeded.value = false;
    try {
      const res = await apiGet<{ hash: string; guildConfig: Record<string, unknown> }>(
        `/api/guilds/${encodeURIComponent(id)}/config`,
      );
      if (guildId.value !== id) return false;
      const block = res.guildConfig ?? {};
      token.hash = res.hash;
      existingGuildBlock.value = block;
      defaultServer.value = typeof block.defaultServer === "string" ? block.defaultServer : null;
      model.value = seedModel(block);
      seeded.value = true;
      return true;
    } catch (err) {
      if (guildId.value === id) {
        seedError.value = errorMessage(err);
      }
      return false;
    } finally {
      seeding.value = false;
    }
  }

  return { ...state, clearSeed, seedFromExisting };
}

export type GuildSeed = ReturnType<typeof useGuildSeed>;
