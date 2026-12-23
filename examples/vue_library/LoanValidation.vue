<script setup lang="ts">
const props = defineProps<{ collection: "regular" | "reference" }>();

// @chartmaker: library.loan.duration
function validateLoan(): boolean {
  return props.collection !== "reference";
}
</script>

<template>
  <p v-show="validateLoan()">Loan available.</p>
</template>
