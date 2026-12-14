<script lang="ts">
	import { page } from '$app/state';
	import { untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { LoaderCircle, Pencil, Plug, Plus, RefreshCw, Trash2 } from '@lucide/svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import SourceDialog from '#lib/components/SourceDialog.svelte';
	import StatusDot from '#lib/components/StatusDot.svelte';
	import { api, errorMessage } from '#lib/client/api.ts';
	import { ago } from '#lib/client/format.ts';
	import { confirmAction, session, toast } from '#lib/client/state.svelte.ts';
	import type { Source } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const admin = $derived(session.viewer?.role === 'admin');

	let open = $state(page.url.searchParams.has('add'));
	let editing = $state<Source | null>(null);
	// The sidebar's and Monitors page's gear: /connections?edit=<id> opens that connection's settings.
	let opened: string | null = null;
	$effect(() => {
		const id = page.url.searchParams.get('edit');
		const s = id && id !== opened ? data.sources.find((x) => x.id === id) : null;
		if (s) untrack(() => ((opened = s.id), edit(s)));
	});
	let syncing = $state<string | null>(null);

	function edit(s: Source | null) {
		editing = s;
		open = true;
	}

	async function sync(s: Source) {
		syncing = s.id;
		try {
			const r = await api.post<{ result: { found: number; added: number; gone: number; error: string | null } }>(`/api/sources/${s.id}/sync`);
			if (r.result.error) toast('error', `${s.name}: sync failed`, r.result.error);
			else toast('success', `${s.name}: ${r.result.found} found`, [r.result.added && `${r.result.added} new`, r.result.gone && `${r.result.gone} gone`].filter(Boolean).join(', ') || undefined);
			await invalidateAll();
		} catch (err) {
			toast('error', "Couldn't sync", errorMessage(err));
		}
		syncing = null;
	}

	async function remove(s: Source) {
		const ok = await confirmAction({ title: `Remove ${s.name}?`, body: `Its ${s.counts.monitors + s.counts.waiting + s.counts.ignored} monitors and their history go too. Monitors you added by hand stay.`, confirmLabel: 'Remove', danger: true });
		if (!ok) return;
		try {
			await api.del(`/api/sources/${s.id}`);
			await invalidateAll();
		} catch (err) {
			toast('error', "Couldn't remove it", errorMessage(err));
		}
	}
</script>

<svelte:head><title>Connections · Vigil</title></svelte:head>

<div class="h-full overflow-y-auto">
	<PageHeader title="Connections" description="Pangolin and Arcane: where Vigil finds what to watch.">
		{#snippet actions()}
			{#if admin}<button class="btn btn-primary" onclick={() => edit(null)}><Plus />Add connection</button>{/if}
		{/snippet}
	</PageHeader>

	<div class="space-y-4 px-4 pb-12 sm:px-8">
		{#each data.sources as s (s.id)}
			<section class="card p-5">
				<div class="flex flex-wrap items-start gap-4">
					<span class="grid size-10 shrink-0 place-items-center rounded-xl bg-muted text-sm font-bold uppercase {s.kind === 'pangolin' ? 'text-primary' : 'text-info'}">{s.kind[0]}</span>
					<div class="min-w-0 flex-1">
						<p class="flex flex-wrap items-center gap-2 text-[0.9375rem] font-semibold tracking-tight">
							{s.name}<span class="badge">{s.kind === 'pangolin' ? 'Pangolin' : 'Arcane'}</span>
							{#if s.monitor}<a href="/m/{s.monitor.id}" class="inline-flex"><StatusDot status={s.monitor.status} /></a>{/if}
						</p>
						<p class="hash mt-0.5 truncate text-muted-foreground">{s.config.url}{s.config.orgId ? ` · ${s.config.orgId}` : ''}</p>
						<p class="mt-2 text-[0.8125rem]">
							{#if s.syncing}<span class="text-primary">Syncing…</span>
							{:else if s.status === 'error'}<span class="text-danger">{s.lastError}</span>
							{:else}Synced {ago(s.syncedAt)} · every {s.config.syncSeconds}s{/if}
						</p>
						<p class="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
							<a class="hover:text-foreground" href="/?source={s.id}">{s.counts.monitors} watched</a>
							{#if s.counts.down}<a class="text-danger hover:underline" href="/?source={s.id}&status=down">{s.counts.down} down</a>{/if}
							{#if s.counts.waiting}<a class="text-primary hover:underline" href="/">{s.counts.waiting} waiting for you</a>{/if}
							{#if s.counts.ignored}<a class="hover:text-foreground" href="/?source={s.id}&status=ignored">{s.counts.ignored} ignored</a>{/if}
							<span>{s.config.autoMonitor ? 'New things are watched right away' : 'New things wait for you'}</span>
						</p>
					</div>
					{#if admin}
						<div class="flex items-center gap-1">
							<button class="btn btn-secondary btn-sm" disabled={syncing === s.id || s.syncing} onclick={() => sync(s)}>{#if syncing === s.id || s.syncing}<LoaderCircle class="animate-spin" />{:else}<RefreshCw />{/if}Sync</button>
							<button class="btn btn-ghost btn-icon btn-sm" title="Edit" onclick={() => edit(s)}><Pencil /></button>
							<button class="btn btn-ghost btn-icon btn-sm hover:text-danger" title="Remove" onclick={() => remove(s)}><Trash2 /></button>
						</div>
					{/if}
				</div>
			</section>
		{:else}
			<div class="card">
				<EmptyState icon={Plug} title="No connections yet" body="Connect Pangolin to watch every resource you publish, and Arcane to watch every container on your Docker hosts. Vigil keeps up as you add and remove them, and links each resource to the containers behind it, so one outage is one alert.">
					{#snippet action()}{#if admin}<button class="btn btn-primary" onclick={() => edit(null)}><Plus />Add connection</button>{/if}{/snippet}
				</EmptyState>
			</div>
		{/each}

		<div class="card p-5 text-[0.8125rem] text-muted-foreground">
			<p class="font-medium text-foreground">How Vigil connects things</p>
			<ul class="mt-2 list-disc space-y-1 pl-5 text-xs">
				<li>A container depends on its Arcane environment, and the environment on reaching Arcane. If Arcane can't be reached, that's one alert, with every container under it.</li>
				<li>A Pangolin resource depends on its site's tunnel and on the container its target points at (by container name, alias, address, or published port). When that container stops, you hear about the container, with the resource listed under it.</li>
				<li>Run Vigil away from what it watches (a NAS, a Pi), and set a heartbeat under Settings, so you also hear when Vigil itself stops.</li>
			</ul>
		</div>
	</div>
</div>

<SourceDialog bind:open source={editing} />
