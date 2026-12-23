<script setup lang="ts">
import {ChartmakerReader} from "@xiaomao361/chartmaker-vue";
import "@xiaomao361/chartmaker-reader/style.css";

// Values come from the existing host session. The server checks access again.
defineProps<{canRead: boolean; sessionRevision: string | number}>();
</script>

<template>
  <ChartmakerReader
    :enabled="canRead"
    :identity-key="sessionRevision"
    endpoint="/rules/"
  />
</template>
