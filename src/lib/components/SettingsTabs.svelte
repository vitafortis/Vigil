<script lang="ts">
	import { page } from '$app/state';
	import PageHeader from './PageHeader.svelte';

	let { admin, description }: { admin: boolean; description: string } = $props();
	const tabs = $derived([{ href: '/settings', label: 'General' }, ...(admin ? [{ href: '/settings/sign-in', label: 'Sign-in & people' }] : [])]);
</script>

<PageHeader title="Settings" {description} />
<div class="flex gap-1 border-b border-border px-4 sm:px-8">
	{#each tabs as t (t.href)}
		{@const active = page.url.pathname === t.href}
		<a href={t.href} class="-mb-px border-b-2 px-3 py-2 text-[0.8125rem] font-medium {active ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}">{t.label}</a>
	{/each}
</div>
