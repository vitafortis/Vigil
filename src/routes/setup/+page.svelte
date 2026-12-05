<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import AuthCard from '#lib/components/AuthCard.svelte';
	import { api, errorMessage } from '#lib/client/api.ts';

	async function setup(email: string, password: string) {
		try {
			await api.post('/api/auth/setup', { email, password });
			await invalidateAll();
			goto('/connections?add');
		} catch (err) {
			return errorMessage(err);
		}
	}
</script>

<svelte:head><title>Set up · Vigil</title></svelte:head>

<AuthCard
	title="Set up Vigil"
	subtitle="Create the admin account. Next, connect Pangolin and Arcane, or add a monitor by hand."
	cta="Create account"
	confirm
	hint="API keys and notification secrets are stored encrypted. Keep Vigil on your LAN, a VPN, or behind your reverse proxy."
	onsubmit={setup}
/>
