<template>
  <p v-if="canBorrow">This book can be borrowed.</p>
  <button :disabled="!canBorrow">Borrow</button>
</template>

<script setup>
import { computed } from "vue";

const props = defineProps({ collection: String });
// @chartmaker: library.loan.duration
const canBorrow = computed(() => props.collection !== "reference");
</script>
