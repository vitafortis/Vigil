<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { CalendarClock, Pencil, Plus, Square, Trash2 } from '@lucide/svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Switch from '#lib/components/Switch.svelte';
	import MaintenanceDialog from '#lib/components/MaintenanceDialog.svelte';
	import { api, errorMessage } from '#lib/client/api.ts';
	import { dateTime, span, until } from '#lib/client/format.ts';
	import { confirmAction, session, toast } from '#lib/client/state.svelte.ts';
	import { canEditMonitors } from '#lib/access.ts';
	import type { Maintenance } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const editor = $derived(canEditMonitors(session.viewer?.role));
	let open = $state(false);
	let editing = $state<Maintenance | null>(null);

	const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
	const when = (w: Maintenance) =>
		w.repeat === 'once'
			? `${dateTime(w.start)} → ${w.end ? dateTime(w.end) : 'until ended'}`
			: `${w.repeat === 'daily' ? 'Every day' : w.days.map((d) => DAYS[d]).join(', ')} at ${w.time}, for ${span((w.durationMin ?? 0) * 60)}`;
	const covers = (w: Maintenance) => {
		if (w.scope.all) return 'Everything';
		const parts = [];
		if (w.scope.sourceIds.length) parts.push(w.scope.sourceIds.map((id) => `all from ${data.sources.find((s) => s.id === id)?.name ?? '?'}`).join(', '));
		if (w.scope.tags.length) parts.push(`tagged ${w.scope.tags.join(', ')}`);
		if (w.scope.monitorIds.length) parts.push(`${w.scope.monitorIds.length} monitor${w.scope.monitorIds.length === 1 ? '' : 's'}`);
		return parts.join(' · ');
	};

	async function set(w: Maintenance, enabled: boolean) {
		await api.put(`/api/maintenance/${w.id}`, { enabled }).catch((err) => toast('error', "Couldn't change it", errorMessage(err)));
		await invalidateAll();
	}

	/** Ends a one-off window now (keeps it, with the end it had). */
	async function endNow(w: Maintenance) {
		const body = { ...w, end: new Date().toISOString() };
		await api.put(`/api/maintenance/${w.id}`, body).catch((err) => toast('error', "Couldn't end it", errorMessage(err)));
		await invalidateAll();
	}

	async function remove(w: Maintenance) {
		if (!(await confirmAction({ title: `Remove "${w.title}"?`, confirmLabel: 'Remove', danger: true }))) return;
		await api.del(`/api/maintenance/${w.id}`).catch((err) => toast('error', "Couldn't remove it", errorMessage(err)));
		await invalidateAll();
	}
</script>

<svelte:head><title>Maintenance · Vigil</title></svelte:head>

<div class="h-full overflow-y-auto">
	<PageHeader title="Maintenance" description="Planned work: checks keep running, alerts don't.">
		{#snippet actions()}
			{#if editor}<button class="btn btn-primary" onclick={() => ((editing = null), (open = true))}><Plus />Plan maintenance</button>{/if}
		{/snippet}
	</PageHeader>

	<div class="px-4 pb-12 sm:px-8">
		<div class="card divide-y divide-border">
			{#each data.windows as w (w.id)}
				<div class="flex flex-wrap items-center gap-3 px-4 py-3 {w.enabled ? '' : 'opacity-60'}">
					<div class="min-w-0 flex-1 basis-60">
						<p class="flex flex-wrap items-center gap-2 text-[0.8125rem] font-medium">
							{w.title}
							{#if w.active}<span class="badge badge-info">On now</span>{:else if w.nextStart}<span class="badge">Next {until(w.nextStart)}</span>{:else if w.enabled}<span class="badge">Over</span>{/if}
						</p>
						<p class="mt-0.5 text-xs text-muted-foreground">{when(w)} · {covers(w)}</p>
					</div>
					{#if editor}
						{#if w.active && w.repeat === 'once'}<button class="btn btn-secondary btn-sm" onclick={() => endNow(w)}><Square />End now</button>{/if}
						<Switch checked={w.enabled} label="On" onchange={(v) => set(w, v)} />
						<button class="btn btn-ghost btn-icon btn-sm" title="Edit" onclick={() => ((editing = w), (open = true))}><Pencil /></button>
						<button class="btn btn-ghost btn-icon btn-sm hover:text-danger" title="Remove" onclick={() => remove(w)}><Trash2 /></button>
					{/if}
				</div>
			{:else}
				<EmptyState icon={CalendarClock} title="No maintenance planned" body="Plan a window before you reboot a server or update the NAS, or set one that repeats (nightly backups, the weekly image pull), so it doesn't wake anyone.">
					{#snippet action()}{#if editor}<button class="btn btn-primary" onclick={() => ((editing = null), (open = true))}><Plus />Plan maintenance</button>{/if}{/snippet}
				</EmptyState>
			{/each}
		</div>
	</div>
</div>

<MaintenanceDialog bind:open window={editing} monitors={data.monitors} sources={data.sources} tags={data.tags} />
