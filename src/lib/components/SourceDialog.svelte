<script lang="ts">
	import { untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { CircleCheck, CircleX, LoaderCircle, PlugZap, Plus, Trash2 } from '@lucide/svelte';
	import Dialog from './Dialog.svelte';
	import Switch from './Switch.svelte';
	import { api, errorMessage } from '#lib/client/api.ts';
	import { toast } from '#lib/client/state.svelte.ts';
	import type { Source, SourceKind } from '#lib/types.ts';

	let { open = $bindable(false), source = null }: { open: boolean; source?: Source | null } = $props();

	type Form = {
		kind: SourceKind;
		name: string;
		url: string;
		orgId: string;
		apiKey: string;
		syncSeconds: string;
		autoMonitor: boolean;
		exclude: string;
		tags: string;
		intervalS: string;
		retries: string;
		checkPublic: boolean;
		acceptStatus: string;
		ignoreTls: boolean;
		environments: string[];
		groups: { name: string; match: string; forgetGone: boolean }[];
	};

	const toForm = (s: Source | null, kind: SourceKind = 'pangolin'): Form => ({
		kind: s?.kind ?? kind,
		name: s?.name ?? '',
		url: s?.config.url ?? ((s?.kind ?? kind) === 'pangolin' ? 'https://api.pangolin.net/v1' : ''),
		orgId: s?.config.orgId ?? '',
		apiKey: '',
		syncSeconds: String(s?.config.syncSeconds ?? 60),
		autoMonitor: s?.config.autoMonitor ?? true,
		exclude: (s?.config.exclude ?? []).join('\n'),
		tags: (s?.config.tags ?? []).join(', '),
		intervalS: String(s?.config.intervalS ?? 60),
		retries: String(s?.config.retries ?? ((s?.kind ?? kind) === 'arcane' ? 2 : 3)),
		checkPublic: s?.config.checkPublic ?? true,
		acceptStatus: s?.config.acceptStatus ?? '200-399,401,403',
		ignoreTls: s?.config.ignoreTls ?? false,
		environments: s?.config.environments ?? [],
		groups: (s?.config.groups ?? []).map((g) => ({ name: g.name, match: g.match.join('\n'), forgetGone: g.forgetGone }))
	});

	let f = $state<Form>(toForm(null));
	let saving = $state(false);
	let testing = $state(false);
	let tested = $state<{ ok: boolean; message: string } | null>(null);
	let envs = $state<{ id: string; name: string; status: string }[]>([]);

	$effect(() => {
		if (open)
			untrack(() => {
				f = toForm(source);
				tested = null;
				envs = [];
			});
	});

	function setKind(k: SourceKind) {
		f = toForm(null, k);
		tested = null;
		envs = [];
	}

	const payload = () => ({
		id: source?.id,
		kind: f.kind,
		name: f.name,
		apiKey: f.apiKey,
		config: {
			url: f.url,
			orgId: f.orgId,
			syncSeconds: f.syncSeconds,
			autoMonitor: f.autoMonitor,
			exclude: f.exclude,
			tags: f.tags,
			intervalS: f.intervalS,
			retries: f.retries,
			checkPublic: f.checkPublic,
			acceptStatus: f.acceptStatus,
			ignoreTls: f.ignoreTls,
			environments: f.environments,
			groups: f.groups
		}
	});

	async function test() {
		testing = true;
		tested = null;
		try {
			const r = await api.post<{ message: string; environments: typeof envs }>('/api/sources/test', payload());
			tested = { ok: true, message: r.message };
			envs = r.environments;
		} catch (err) {
			tested = { ok: false, message: errorMessage(err) };
		}
		testing = false;
	}

	async function save(e: SubmitEvent) {
		e.preventDefault();
		saving = true;
		try {
			const r = source
				? await api.patch<{ result: { added: number; error: string | null } }>(`/api/sources/${source.id}`, payload())
				: await api.post<{ result: { found: number; added: number; error: string | null } }>('/api/sources', payload());
			if (r.result.error) toast('error', 'Saved, but the sync failed', r.result.error);
			else toast('success', source ? 'Saved' : 'Connected', r.result.added ? `Found ${r.result.added} new thing${r.result.added === 1 ? '' : 's'} to watch` : undefined);
			open = false;
			await invalidateAll();
		} catch (err) {
			toast('error', "Couldn't save", errorMessage(err));
		}
		saving = false;
	}

	const toggleEnv = (id: string) => (f.environments = f.environments.includes(id) ? f.environments.filter((x) => x !== id) : [...f.environments, id]);
</script>

<Dialog bind:open title={source ? `Edit ${source.name}` : 'Connect Pangolin or Arcane'} description="Vigil asks it what exists, and watches each thing it finds." width="max-w-2xl">
	<form id="source-form" class="space-y-5" onsubmit={save}>
		{#if !source}
			<div class="grid grid-cols-2 gap-2">
				{#each [{ k: 'pangolin', title: 'Pangolin', body: 'Resources (each public address) and sites (Newt tunnels)' }, { k: 'arcane', title: 'Arcane', body: 'Environments (Docker hosts) and their containers' }] as o (o.k)}
					<button type="button" class="rounded-lg border p-3 text-left {f.kind === o.k ? 'border-primary bg-primary-soft' : 'border-border hover:bg-surface'}" onclick={() => setKind(o.k as SourceKind)}>
						<span class="text-[0.8125rem] font-semibold">{o.title}</span>
						<span class="mt-0.5 block text-xs text-muted-foreground">{o.body}</span>
					</button>
				{/each}
			</div>
		{/if}

		<div class="rounded-lg bg-surface px-3 py-2.5 text-xs text-muted-foreground">
			{#if f.kind === 'pangolin'}
				In Pangolin: <b class="font-medium text-foreground">Organization → API Keys → Generate</b>, with permission to <b class="font-medium text-foreground">list resources, targets and sites</b>. Pangolin Cloud's API is <code class="font-mono">https://api.pangolin.net/v1</code>; a self-hosted one serves it on its integration port, under <code class="font-mono">/v1</code>. The organization ID is in the dashboard's address (<code class="font-mono">/&lt;org-id&gt;/settings</code>).
			{:else}
				In Arcane (3.0 or newer): <b class="font-medium text-foreground">Settings → API Keys → Create</b>. The address is the one you open Arcane at, e.g. <code class="font-mono">http://192.168.1.20:3552</code>. Containers labelled <code class="font-mono">vigil.ignore=true</code> are skipped, and <code class="font-mono">vigil.tags=media,critical</code> tags them.
			{/if}
		</div>

		<div class="grid gap-4 sm:grid-cols-2">
			<div class="sm:col-span-2">
				<label class="label" for="s-url">{f.kind === 'pangolin' ? 'API address' : 'Arcane address'}</label>
				<input id="s-url" class="input font-mono text-xs" bind:value={f.url} required placeholder={f.kind === 'pangolin' ? 'https://api.pangolin.net/v1' : 'http://arcane.lan:3552'} oninput={() => (tested = null)} />
			</div>
			{#if f.kind === 'pangolin'}
				<div>
					<label class="label" for="s-org">Organization ID</label>
					<input id="s-org" class="input font-mono text-xs" bind:value={f.orgId} required placeholder="home" />
				</div>
			{/if}
			<div class={f.kind === 'pangolin' ? '' : 'sm:col-span-2'}>
				<label class="label" for="s-key">API key</label>
				<input id="s-key" class="input font-mono text-xs" type="password" autocomplete="off" bind:value={f.apiKey} required={!source} placeholder={source?.hasKey ? '•••••••• stored; type to replace' : f.kind === 'arcane' ? 'arc_…' : ''} />
			</div>
			<div class="sm:col-span-2">
				<label class="label" for="s-name">Name <span class="font-normal text-muted-foreground">· optional</span></label>
				<input id="s-name" class="input" bind:value={f.name} placeholder={f.kind === 'pangolin' ? 'Pangolin' : 'Arcane'} />
			</div>
		</div>

		{#if tested}
			<p class="flex items-start gap-2 rounded-lg px-3 py-2 text-[0.8125rem] {tested.ok ? 'border border-success/30 bg-success/10 text-success' : 'border border-danger/30 bg-danger/10 text-danger'}">
				{#if tested.ok}<CircleCheck class="mt-0.5 size-4 shrink-0" />{:else}<CircleX class="mt-0.5 size-4 shrink-0" />{/if}{tested.message}
			</p>
		{/if}

		{#if f.kind === 'arcane' && (envs.length || f.environments.length)}
			<div>
				<p class="label">Environments <span class="font-normal text-muted-foreground">· none ticked: all of them</span></p>
				<div class="flex flex-wrap gap-2">
					{#each envs.length ? envs : f.environments.map((id) => ({ id, name: `#${id}`, status: '' })) as e (e.id)}
						<label class="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[0.8125rem] {f.environments.includes(e.id) ? 'border-primary bg-primary-soft' : 'border-border'}">
							<input type="checkbox" class="accent-[var(--color-primary)]" checked={f.environments.includes(e.id)} onchange={() => toggleEnv(e.id)} />{e.name}{#if e.status}<span class="text-xs text-muted-foreground">{e.status}</span>{/if}
						</label>
					{/each}
				</div>
			</div>
		{/if}

		<div class="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
			<span>
				<span class="text-[0.8125rem] font-medium">Watch new things right away</span>
				<span class="mt-0.5 block text-xs text-muted-foreground">Off: they wait on the Monitors page until someone says watch or ignore.</span>
			</span>
			<Switch bind:checked={f.autoMonitor} label="Watch new things right away" />
		</div>

		{#if f.kind === 'pangolin'}
			<div class="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
				<span>
					<span class="text-[0.8125rem] font-medium">Also check each address from here</span>
					<span class="mt-0.5 block text-xs text-muted-foreground">
						Pangolin's target health checks and site status always count. This adds an HTTP check like a visitor's, catching DNS, certificate and Pangolin outages. Behind Pangolin's sign-in, the login redirect counts as up, so turn on health checks on the targets to see the app itself.
					</span>
				</span>
				<Switch bind:checked={f.checkPublic} label="Check addresses" />
			</div>
			{#if f.checkPublic}
				<div class="grid gap-4 sm:grid-cols-2">
					<div>
						<label class="label" for="s-acc">Up when the status is</label>
						<input id="s-acc" class="input font-mono text-xs" bind:value={f.acceptStatus} />
					</div>
					<label class="flex items-center gap-2 self-end pb-2 text-[0.8125rem]"><input type="checkbox" class="accent-[var(--color-primary)]" bind:checked={f.ignoreTls} />Ignore TLS errors</label>
				</div>
			{/if}
		{/if}

		<div class="grid grid-cols-3 gap-4">
			<div>
				<label class="label" for="s-sync">Ask every (s)</label>
				<input id="s-sync" class="input" inputmode="numeric" bind:value={f.syncSeconds} />
			</div>
			<div>
				<label class="label" for="s-int">{f.kind === 'pangolin' ? 'Check addresses every (s)' : 'New monitors: every (s)'}</label>
				<input id="s-int" class="input" inputmode="numeric" bind:value={f.intervalS} />
			</div>
			<div>
				<label class="label" for="s-ret">Down after (fails)</label>
				<input id="s-ret" class="input" inputmode="numeric" bind:value={f.retries} />
			</div>
		</div>

		{#if f.kind === 'arcane'}
			<div>
				<p class="label">Group containers</p>
				<p class="-mt-1 mb-2 text-xs text-muted-foreground">
					For containers that come and go under changing names, like one per task or session. Matching containers fold under one row that's up, partial or down, like a compose project, and a new one is watched when its group is. Patterns: a name like <code class="font-mono">orbital-*</code>, <code class="font-mono">image:ghcr.io/me/worker*</code> or <code class="font-mono">label:role=worker</code>; the first group that matches wins. A <code class="font-mono">vigil.group=name</code> label does the same from the container.
				</p>
				<div class="space-y-2">
					{#each f.groups as g, i (i)}
						<div class="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_auto]">
							<input class="input" placeholder="Orbital sessions" aria-label="Group name" bind:value={g.name} />
							<textarea class="input min-h-9 py-2 font-mono text-xs" rows={Math.max(1, g.match.split('\n').length)} placeholder="image:ghcr.io/vitafortis/orbital-session*" aria-label="Patterns, one per line" bind:value={g.match}></textarea>
							<button type="button" class="btn btn-ghost btn-icon self-start" aria-label="Remove group {g.name}" onclick={() => (f.groups = f.groups.filter((_, j) => j !== i))}><Trash2 /></button>
							<label class="flex items-center gap-2 text-xs text-muted-foreground sm:col-span-3"><input type="checkbox" class="accent-[var(--color-primary)]" bind:checked={g.forgetGone} />Forget a container once it's gone, with its history, instead of keeping it under "no longer listed"</label>
						</div>
					{/each}
					<button type="button" class="btn btn-secondary btn-sm" onclick={() => (f.groups = [...f.groups, { name: '', match: '', forgetGone: true }])}><Plus />Add a group</button>
				</div>
			</div>
		{/if}

		<div class="grid gap-4 sm:grid-cols-2">
			<div>
				<label class="label" for="s-ex">Skip these names <span class="font-normal text-muted-foreground">· one per line, * wildcards</span></label>
				<textarea id="s-ex" class="input min-h-20 py-2 font-mono text-xs" placeholder={f.kind === 'arcane' ? '*-backup\nwatchtower\nproject:test-*' : '*-backup\nwatchtower'} bind:value={f.exclude}></textarea>
				{#if f.kind === 'arcane'}<p class="mt-1 text-xs text-muted-foreground"><code>project:name</code> skips a whole compose project.</p>{/if}
			</div>
			<div>
				<label class="label" for="s-tags">Tag everything from here</label>
				<input id="s-tags" class="input" placeholder={f.kind === 'pangolin' ? 'public' : 'hp-server'} bind:value={f.tags} />
				<p class="mt-1 text-xs text-muted-foreground">For notification rules and maintenance windows.</p>
			</div>
		</div>
	</form>
	{#snippet footer()}
		<button type="button" class="btn btn-secondary mr-auto" disabled={testing || !f.url} onclick={test}>{#if testing}<LoaderCircle class="animate-spin" />{:else}<PlugZap />{/if}Test</button>
		<button type="button" class="btn btn-ghost" onclick={() => (open = false)}>Cancel</button>
		<button class="btn btn-primary" form="source-form" disabled={saving}>{#if saving}<LoaderCircle class="animate-spin" />{/if}{source ? 'Save and sync' : 'Connect'}</button>
	{/snippet}
</Dialog>
