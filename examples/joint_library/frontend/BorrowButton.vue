<script setup>
import {computed} from "vue";
import {allowArchive} from "../shared/policy.mjs";

const props = defineProps({collection: String});

// @chartmaker: library.loan.eligibility
const canBorrow = computed(() => props.collection === "regular" || (props.collection === "archive" && allowArchive));
</script>

<template>
  <button :disabled="!canBorrow">外借</button>
</template>
