<script setup>
// The line under a form: a hint or error the form shows (role status), cleared as soon as you type again.
defineProps({ text: { type: String, default: '' }, warn: { type: Boolean, default: false } });
</script>

<template>
  <span class="send-status" :class="{ 'send-status--warn': warn }" role="status">{{ text }}</span>
</template>
