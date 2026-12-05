<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { ExternalLink, LayoutTemplate, Pencil, Plus, Trash2 } from '@lucide/svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import CopyField from '#lib/components/CopyField.svelte';
	import StatusPageDialog from '#lib/components/StatusPageDialog.svelte';
	import { api, errorMessage } from '#lib/client/api.ts';
	import { confirmAction, session, toast } from '#lib/client/state.svelte.ts';
	import { canEditMonitors } from '#lib/access.ts';
	import type { StatusPage } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const editor = $derived(canEditMonitors(session.viewer?.role));
	let open = $state(false);
	let editing = $state<StatusPage | null>(null);

	async function remove(p: StatusPage) {
		if (!(await confirmAction({ title: `Remove ${p.title}?`, body: `/status/${p.slug} stops working.`, confirmLabel: 'Remove', danger: true }))) return;
		await api.del(`/api/status-pages/${p.id}`).catch((err) => toast('error', "Couldn't remove it", errorMessage(err)));
		await invalidateAll();
	}
</script>

<svelte:head><title>Status pages · Vigil</title></svelte:head>

<div class="h-full overflow-y-auto">
	<PageHeader title="Status pages" description="Public pages for the people who use your services.">
		{#snippet actions()}
			{#if editor}<button class="btn btn-primary" onclick={() => ((editing = null), (open = true))}><Plus />New status page</button>{/if}
		{/snippet}
	</PageHeader>

	<div class="space-y-3 px-4 pb-12 sm:px-8">
		{#each data.pages as p (p.id)}
			<section class="card p-5">
				<div class="flex flex-wrap items-start gap-3">
					<div class="min-w-0 flex-1">
						<p class="flex items-center gap-2 text-[0.9375rem] font-semibold tracking-tight">{p.title}{#if !p.published}<span class="badge">Unpublished</span>{/if}</p>
						<p class="mt-0.5 text-xs text-muted-foreground">{p.groups.reduce((n, g) => n + g.monitorIds.length, 0)} monitors in {p.groups.length} group{p.groups.length === 1 ? '' : 's'}</p>
					</div>
					<a class="btn btn-secondary btn-sm" href="/status/{p.slug}" target="_blank"><ExternalLink />Open</a>
					{#if editor}
						<button class="btn btn-ghost btn-icon btn-sm" title="Edit" onclick={() => ((editing = p), (open = true))}><Pencil /></button>
						<button class="btn btn-ghost btn-icon btn-sm hover:text-danger" title="Remove" onclick={() => remove(p)}><Trash2 /></button>
					{/if}
				</div>
				<div class="mt-3"><CopyField value="{data.base}/status/{p.slug}" /></div>
			</section>
		{:else}
			<div class="card">
				<EmptyState icon={LayoutTemplate} title="No status pages" body="A page anyone can open, without signing in, showing whether the services you pick are up and how they did over 90 days. Put only /status/ behind your reverse proxy's public side.">
					{#snippet action()}{#if editor}<button class="btn btn-primary" onclick={() => ((editing = null), (open = true))}><Plus />New status page</button>{/if}{/snippet}
				</EmptyState>
			</div>
		{/each}
	</div>
</div>

<StatusPageDialog bind:open statusPage={editing} monitors={data.monitors} />
