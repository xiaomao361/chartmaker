<template>
  <p v-show="canBorrow">Loan available.</p>
  <button :disabled="!validateLoan()">Borrow at desk</button>
</template>

<script>
export default {
  props: { collection: String },
  computed: {
    canBorrow() {
      return this.collection !== "reference";
    },
  },
  methods: {
    validateLoan() {
      return this.collection !== "reference";
    },
  },
};
</script>
