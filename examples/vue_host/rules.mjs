import {defineAsyncComponent} from "vue";

// Register a route only when this export is non-null. The flag is public.
// No component or private data is imported by the disabled build.
export const RulesPage = import.meta.env.VITE_CHARTMAKER === "true"
  ? defineAsyncComponent(() => import("./RulesPage.vue"))
  : null;
