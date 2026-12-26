<template>
  <div class="login-screen">
    <main class="login-card">
      <div class="brand-mark"><i class="pi pi-box" aria-hidden="true" /></div>
      <p class="login-brand">{{ t("app.name") }}</p>
      <h1>{{ t("login.title") }}</h1>
      <p class="login-hint muted small">
        {{ t("login.hintLead") }} <code class="mono">adminUsers</code>.
      </p>
      <Button
        :label="t('login.button')"
        icon="pi pi-discord"
        class="discord-btn"
        @click="goLogin"
      />
    </main>
  </div>
</template>

<script setup lang="ts">
// The sign-in card shown to a visitor without a session.
import Button from "primevue/button";
import { t } from "../../i18n";

function goLogin(): void {
  window.location.href = "/auth/login";
}
</script>

<style scoped>
.login-screen {
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: var(--space-5);
}
.login-card {
  background: var(--surface-nav);
  border: 1px solid var(--border);
  border-radius: var(--radius-surface);
  padding: 40px 44px;
  text-align: center;
  max-width: 380px;
  width: 100%;
  box-shadow: var(--shadow-overlay);
}
.login-brand { margin: 16px 0 2px; color: var(--text-dim); font-weight: 500; }
.login-card h1 { margin: 0; font-size: var(--text-2xl); font-weight: 600; }
.login-hint { margin: 18px 0 22px; }
.discord-btn { width: 100%; min-height: var(--touch-min); }
:deep(.discord-btn.p-button) {
  background: var(--discord);
  border-color: var(--discord);
  color: var(--on-brand);
}
:deep(.discord-btn.p-button:hover) {
  background: var(--discord-strong);
  border-color: var(--discord-strong);
}

.brand-mark {
  width: 56px; height: 56px;
  border-radius: var(--radius-surface);
  display: grid; place-items: center;
  margin: 0 auto;
  background: var(--accent-tint);
  border: 1px solid var(--accent-border);
  color: var(--accent);
  font-size: 26px;
}
</style>
