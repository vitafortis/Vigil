<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { BellRing, CircleAlert, Pencil, Plus, Route, Send, Trash2 } from '@lucide/svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Switch from '#lib/components/Switch.svelte';
	import ChannelDialog from '#lib/components/ChannelDialog.svelte';
	import RuleDialog from '#lib/components/RuleDialog.svelte';
	import { api, errorMessage } from '#lib/client/api.ts';
	import { ago, span } from '#lib/client/format.ts';
	import { confirmAction, session, toast } from '#lib/client/state.svelte.ts';
	import { CHANNEL_LABEL, KIND_LABEL } from '#lib/monitors.ts';
	import type { Channel, Rule } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const admin = $derived(session.viewer?.role === 'admin');

	let channelOpen = $state(false);
	let editingChannel = $state<Channel | null>(null);
	let ruleOpen = $state(false);
	let editingRule = $state<Rule | null>(null);

	const channelName = (id: string) => data.channels.find((c) => c.id === id)?.name ?? '(removed)';
	const sourceName = (id: string) => data.sources.find((s) => s.id === id)?.name ?? '(removed)';

	async function testChannel(c: Channel) {
		try {
			await api.post('/api/channels/test', { id: c.id, kind: c.kind, name: c.name, config: c.config, secrets: {} });
			toast('success', `Sent a test to ${c.name}`);
		} catch (err) {
			toast('error', `${c.name}: not sent`, errorMessage(err));
		}
		await invalidateAll();
	}

	async function toggleChannel(c: Channel, enabled: boolean) {
		await api.patch(`/api/channels/${c.id}`, { enabled }).catch((err) => toast('error', "Couldn't change it", errorMessage(err)));
		await invalidateAll();
	}

	async function removeChannel(c: Channel) {
		if (!(await confirmAction({ title: `Remove ${c.name}?`, confirmLabel: 'Remove', danger: true }))) return;
		await api.del(`/api/channels/${c.id}`).catch((err) => toast('error', "Couldn't remove it", errorMessage(err)));
		await invalidateAll();
	}

	async function removeRule(r: Rule) {
		if (!(await confirmAction({ title: `Remove the rule "${r.name}"?`, confirmLabel: 'Remove', danger: true }))) return;
		await api.del(`/api/rules/${r.id}`).catch((err) => toast('error', "Couldn't remove it", errorMessage(err)));
		await invalidateAll();
	}

	function describe(r: Rule): string {
		const parts = [];
		if (r.match.sourceIds.length) parts.push(`from ${r.match.sourceIds.map(sourceName).join(' or ')}`);
		if (r.match.kinds.length) parts.push(r.match.kinds.map((k) => KIND_LABEL[k]).join(' or '));
		if (r.match.tags.length) parts.push(`tagged ${r.match.tags.join(' or ')}`);
		if (r.match.names.length) parts.push(`named ${r.match.names.join(' or ')}`);
		return parts.length ? parts.join(', ') : 'Every monitor';
	}
</script>

<svelte:head><title>Notifications · Vigil</title></svelte:head>

<div class="h-full overflow-y-auto">
	<PageHeader title="Notifications" description="Where alerts go, and which go where.">
		{#snippet actions()}
			{#if admin}<button class="btn btn-primary" onclick={() => ((editingChannel = null), (channelOpen = true))}><Plus />Add channel</button>{/if}
		{/snippet}
	</PageHeader>

	<div class="space-y-6 px-4 pb-12 sm:px-8">
		<section>
			<h2 class="mb-3 flex items-center gap-2 text-[0.9375rem] font-semibold tracking-tight"><BellRing class="size-4 text-primary" />Channels</h2>
			<div class="card divide-y divide-border">
				{#each data.channels as c (c.id)}
					<div class="flex flex-wrap items-center gap-3 px-4 py-3">
						<div class="min-w-0 flex-1 basis-56">
							<p class="flex flex-wrap items-center gap-2 text-[0.8125rem] font-medium">
								{c.name}<span class="badge">{CHANNEL_LABEL[c.kind]}</span>
								{#if c.isDefault}<span class="badge badge-primary">Default</span>{/if}
								{#if !c.sendRecovery}<span class="badge">No recoveries</span>{/if}
							</p>
							<p class="mt-0.5 truncate text-xs {c.lastError ? 'text-danger' : 'text-muted-foreground'}">
								{#if c.lastError}<CircleAlert class="mr-1 inline size-3" />Last send failed: {c.lastError}{:else if c.lastSentAt}Last sent {ago(c.lastSentAt)}{:else}Nothing sent yet{/if}
							</p>
						</div>
						{#if admin}
							<div class="flex items-center gap-1">
								<Switch checked={c.enabled} label="On" onchange={(v) => toggleChannel(c, v)} />
								<button class="btn btn-ghost btn-sm" onclick={() => testChannel(c)}><Send />Test</button>
								<button class="btn btn-ghost btn-icon btn-sm" title="Edit" onclick={() => ((editingChannel = c), (channelOpen = true))}><Pencil /></button>
								<button class="btn btn-ghost btn-icon btn-sm hover:text-danger" title="Remove" onclick={() => removeChannel(c)}><Trash2 /></button>
							</div>
						{/if}
					</div>
				{:else}
					<EmptyState icon={BellRing} title="No channels yet" body="Slack, Discord, Teams, email, text messages (Twilio), ntfy, Gotify, Telegram, Pushover, Matrix, Apprise or any webhook. Until there's one, Vigil only shows outages here.">
						{#snippet action()}{#if admin}<button class="btn btn-primary" onclick={() => ((editingChannel = null), (channelOpen = true))}><Plus />Add channel</button>{/if}{/snippet}
					</EmptyState>
				{/each}
			</div>
		</section>

		<section>
			<div class="mb-3 flex items-center justify-between gap-3">
				<div>
					<h2 class="flex items-center gap-2 text-[0.9375rem] font-semibold tracking-tight"><Route class="size-4 text-primary" />Rules</h2>
					<p class="mt-0.5 text-xs text-muted-foreground">Default channels get everything; rules add channels for some monitors, send them only to some, or remind more or less often. A monitor can also pick its own.</p>
				</div>
				{#if admin && data.channels.length}<button class="btn btn-secondary btn-sm" onclick={() => ((editingRule = null), (ruleOpen = true))}><Plus />Add rule</button>{/if}
			</div>
			<div class="card divide-y divide-border">
				{#each data.rules as r (r.id)}
					<div class="flex flex-wrap items-center gap-3 px-4 py-3 {r.enabled ? '' : 'opacity-60'}">
						<div class="min-w-0 flex-1 basis-56">
							<p class="text-[0.8125rem] font-medium">{r.name}{#if !r.enabled}<span class="badge ml-2">Off</span>{/if}</p>
							<p class="mt-0.5 text-xs text-muted-foreground">{describe(r)}{#if r.channelIds.length}{' → '}{r.exclusive ? 'only ' : ''}{r.channelIds.map(channelName).join(', ')}{/if}{#if r.reminderMin != null}{' · '}{r.reminderMin ? `remind every ${span(r.reminderMin * 60)}` : 'no reminders'}{/if}</p>
						</div>
						{#if admin}
							<button class="btn btn-ghost btn-icon btn-sm" title="Edit" onclick={() => ((editingRule = r), (ruleOpen = true))}><Pencil /></button>
							<button class="btn btn-ghost btn-icon btn-sm hover:text-danger" title="Remove" onclick={() => removeRule(r)}><Trash2 /></button>
						{/if}
					</div>
				{:else}
					<p class="px-4 py-5 text-center text-xs text-muted-foreground">No rules: every alert goes to the default channels.</p>
				{/each}
			</div>
		</section>

		<section class="card p-5 text-[0.8125rem]">
			<h2 class="text-[0.9375rem] font-semibold tracking-tight">When alerts go out</h2>
			<ul class="mt-2 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
				<li>A monitor is down after failing its checks a set number of times in a row (Settings: {data.settings.retries} by default), checked again every 20 seconds while it's failing.</li>
				<li>Alerts wait {data.settings.groupSeconds} seconds, so a host going down sends one message naming it, with what's down because of it listed underneath.</li>
				<li>{data.settings.reminderMin ? `While something stays down, a reminder every ${span(data.settings.reminderMin * 60)}` : 'No reminders while something stays down'}{data.rules.some((r) => r.enabled && r.reminderMin != null) ? ', unless a rule says otherwise.' : '.'} When it's back, a recovery (on channels that send them).</li>
				<li>Certificates: a warning 14 days before one expires (per monitor), then at 7, 3 and 1 days.</li>
			</ul>
			{#if admin}<a class="mt-3 inline-block text-xs font-medium text-primary hover:underline" href="/settings">Change these in Settings →</a>{/if}
		</section>
	</div>
</div>

<ChannelDialog bind:open={channelOpen} channel={editingChannel} />
<RuleDialog bind:open={ruleOpen} rule={editingRule} channels={data.channels} sources={data.sources} tags={data.tags} />
