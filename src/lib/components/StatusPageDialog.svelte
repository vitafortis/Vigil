<script lang="ts">
	import { untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { ArrowDown, ArrowUp, LoaderCircle, Plus, X } from '@lucide/svelte';
	import Dialog from './Dialog.svelte';
	import Switch from './Switch.svelte';
	import KindIcon from './KindIcon.svelte';
	import { api, errorMessage } from '#lib/client/api.ts';
	import { toast } from '#lib/client/state.svelte.ts';
	import type { Monitor, StatusPage, StatusPageGroup } from '#lib/types.ts';

	let { open = $bindable(false), statusPage = null, monitors }: { open: boolean; statusPage?: StatusPage | null; monitors: Pick<Monitor, 'id' | 'name' | 'kind'>[] } = $props();

	let title = $state('');
	let slug = $state('');
	let description = $state('');
	let groups = $state<StatusPageGroup[]>([]);
	let showDetails = $state(false);
	let published = $state(true);
	let filter = $state<string[]>([]);
	let saving = $state(false);

	$effect(() => {
		if (open)
			untrack(() => {
				title = statusPage?.title ?? '';
				slug = statusPage?.slug ?? '';
				description = statusPage?.description ?? '';
				groups = statusPage?.groups.map((g) => ({ ...g, monitorIds: [...g.monitorIds] })) ?? [{ name: 'Services', monitorIds: [] }];
				showDetails = statusPage?.showDetails ?? false;
				published = statusPage?.published ?? true;
				filter = groups.map(() => '');
			});
	});

	const byId = $derived(new Map(monitors.map((m) => [m.id, m])));
	const autoSlug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

	function move(gi: number, i: number, d: number) {
		const ids = groups[gi].monitorIds;
		const j = i + d;
		if (j < 0 || j >= ids.length) return;
		[ids[i], ids[j]] = [ids[j], ids[i]];
	}

	async function save(e: SubmitEvent) {
		e.preventDefault();
		saving = true;
		const body = { title, slug: slug || autoSlug(title), description, groups, showDetails, published };
		try {
			if (statusPage) await api.put(`/api/status-pages/${statusPage.id}`, body);
			else await api.post('/api/status-pages', body);
			open = false;
			await invalidateAll();
		} catch (err) {
			toast('error', "Couldn't save", errorMessage(err));
		}
		saving = false;
	}
</script>

<Dialog bind:open title={statusPage ? `Edit ${statusPage.title}` : 'New status page'} description="A public page anyone with the link can open, without signing in. It shows only what you put on it." width="max-w-2xl">
	<form id="sp-form" class="space-y-5" onsubmit={save}>
		<div class="grid gap-4 sm:grid-cols-2">
			<div>
				<label class="label" for="sp-title">Title</label>
				<input id="sp-title" class="input" placeholder="Home services" bind:value={title} required />
			</div>
			<div>
				<label class="label" for="sp-slug">Address</label>
				<div class="flex items-center rounded-lg border border-input bg-background pl-3 font-mono text-xs text-muted-foreground shadow-surface focus-within:border-primary">
					/status/<input id="sp-slug" class="h-9 min-w-0 flex-1 bg-transparent pr-3 text-foreground outline-none" placeholder={autoSlug(title) || 'home'} bind:value={slug} />
				</div>
			</div>
			<div class="sm:col-span-2">
				<label class="label" for="sp-desc">Note at the top <span class="font-normal text-muted-foreground">· optional</span></label>
				<textarea id="sp-desc" class="input min-h-16 py-2" bind:value={description}></textarea>
			</div>
		</div>

		{#each groups as g, gi (gi)}
			<div class="rounded-lg border border-border p-3">
				<div class="flex items-center gap-2">
					<input class="input h-8 font-medium" placeholder="Group name" bind:value={g.name} />
					<button type="button" class="btn btn-ghost btn-icon btn-sm" title="Remove group" onclick={() => (groups = groups.filter((_, i) => i !== gi))}><X /></button>
				</div>
				<div class="mt-2 space-y-0.5">
					{#each g.monitorIds as id, i (id)}
						{@const m = byId.get(id)}
						<div class="flex items-center gap-2 rounded px-2 py-1 text-[0.8125rem] hover:bg-surface">
							{#if m}<KindIcon kind={m.kind} class="size-3.5" />{m.name}{:else}<span class="text-muted-foreground">(removed)</span>{/if}
							<span class="ml-auto flex">
								<button type="button" class="btn btn-ghost btn-icon btn-sm" aria-label="Up" onclick={() => move(gi, i, -1)}><ArrowUp /></button>
								<button type="button" class="btn btn-ghost btn-icon btn-sm" aria-label="Down" onclick={() => move(gi, i, 1)}><ArrowDown /></button>
								<button type="button" class="btn btn-ghost btn-icon btn-sm" aria-label="Remove" onclick={() => (g.monitorIds = g.monitorIds.filter((x) => x !== id))}><X /></button>
							</span>
						</div>
					{/each}
				</div>
				<input class="input mt-2 h-8 text-xs" placeholder="Add monitors: type to find…" bind:value={filter[gi]} />
				{#if filter[gi]}
					<div class="mt-1 max-h-36 overflow-y-auto">
						{#each monitors.filter((m) => !g.monitorIds.includes(m.id) && m.name.toLowerCase().includes(filter[gi].toLowerCase())).slice(0, 30) as m (m.id)}
							<button type="button" class="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[0.8125rem] hover:bg-surface" onclick={() => (g.monitorIds = [...g.monitorIds, m.id])}><Plus class="size-3.5 text-primary" /><KindIcon kind={m.kind} class="size-3.5" />{m.name}</button>
						{/each}
					</div>
				{/if}
			</div>
		{/each}
		<button type="button" class="btn btn-secondary btn-sm" onclick={() => ((groups = [...groups, { name: '', monitorIds: [] }]), (filter = [...filter, '']))}><Plus />Add group</button>

		<div class="divide-y divide-border rounded-lg border border-border">
			<div class="flex items-center justify-between gap-4 p-3">
				<span>
					<span class="text-[0.8125rem] font-medium">Show response times</span>
					<span class="mt-0.5 block text-xs text-muted-foreground">Off: just up, down and the last 90 days. Addresses and error messages are never shown.</span>
				</span>
				<Switch bind:checked={showDetails} label="Show response times" />
			</div>
			<div class="flex items-center justify-between gap-4 p-3">
				<span>
					<span class="text-[0.8125rem] font-medium">Published</span>
					<span class="mt-0.5 block text-xs text-muted-foreground">Off: the address shows nothing.</span>
				</span>
				<Switch bind:checked={published} label="Published" />
			</div>
		</div>
	</form>
	{#snippet footer()}
		<button type="button" class="btn btn-ghost" onclick={() => (open = false)}>Cancel</button>
		<button class="btn btn-primary" form="sp-form" disabled={saving}>{#if saving}<LoaderCircle class="animate-spin" />{/if}Save</button>
	{/snippet}
</Dialog>
