<script lang="ts">
	import { ArrowDownCircle, ArrowUpCircle, BellOff, CalendarClock, CircleAlert, CirclePause, CircleHelp, Eye, History, LayoutTemplate, Pencil, Plug, Plus, RefreshCw, Route, Settings, Sparkles, Trash2, User } from '@lucide/svelte';
	import type { Component } from 'svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import { ago, dateTime, span } from '#lib/client/format.ts';
	import { STATUS_LABEL } from '#lib/monitors.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let tab = $state<'status' | 'changes'>('status');

	const ACTIONS: Record<string, { label: string; icon: Component<{ class?: string }>; tone?: string }> = {
		'connection.add': { label: 'Added connection', icon: Plug },
		'connection.update': { label: 'Changed connection', icon: Plug },
		'connection.remove': { label: 'Removed connection', icon: Trash2, tone: 'text-danger' },
		'connection.discovered': { label: 'Discovered', icon: Sparkles, tone: 'text-primary' },
		'monitor.add': { label: 'Added monitor', icon: Plus },
		'monitor.update': { label: 'Changed monitor', icon: Pencil },
		'monitor.remove': { label: 'Deleted monitor', icon: Trash2, tone: 'text-danger' },
		'monitor.pause': { label: 'Paused', icon: CirclePause },
		'monitor.resume': { label: 'Resumed', icon: RefreshCw },
		'monitor.ignore': { label: 'Ignored', icon: BellOff },
		'monitors.monitor': { label: 'Watching', icon: Eye },
		'monitors.pause': { label: 'Paused', icon: CirclePause },
		'monitors.ignore': { label: 'Ignored', icon: BellOff },
		'monitors.delete': { label: 'Deleted monitors', icon: Trash2, tone: 'text-danger' },
		'monitors.tag': { label: 'Tagged', icon: Pencil },
		'channel.add': { label: 'Added channel', icon: Plus },
		'channel.update': { label: 'Changed channel', icon: Pencil },
		'channel.remove': { label: 'Removed channel', icon: Trash2, tone: 'text-danger' },
		'notify.failed': { label: 'Notification failed', icon: CircleAlert, tone: 'text-danger' },
		'rule.add': { label: 'Added rule', icon: Route },
		'rule.update': { label: 'Changed rule', icon: Route },
		'rule.remove': { label: 'Removed rule', icon: Trash2 },
		'maintenance.add': { label: 'Planned maintenance', icon: CalendarClock },
		'maintenance.update': { label: 'Changed maintenance', icon: CalendarClock },
		'maintenance.remove': { label: 'Removed maintenance', icon: Trash2 },
		'status-page.add': { label: 'Added status page', icon: LayoutTemplate },
		'status-page.update': { label: 'Changed status page', icon: LayoutTemplate },
		'status-page.remove': { label: 'Removed status page', icon: Trash2 },
		'settings.update': { label: 'Changed settings', icon: Settings },
		'settings.sign-in': { label: 'Changed sign-in', icon: Settings },
		'user.add': { label: 'Added user', icon: User },
		'user.role': { label: 'Changed role', icon: User },
		'user.password': { label: 'Set a password', icon: User },
		'user.remove': { label: 'Removed user', icon: User }
	};
	const meta = (a: string) => ACTIONS[a] ?? { label: a, icon: History };
	const statusIcon = { down: ArrowDownCircle, up: ArrowUpCircle } as Record<string, Component<{ class?: string }>>;
	const statusTone: Record<string, string> = { down: 'text-danger', up: 'text-success', maintenance: 'text-info' };
</script>

<svelte:head><title>Activity · Vigil</title></svelte:head>

<div class="h-full overflow-y-auto">
	<PageHeader title="Activity" description="What went down and came back, and who changed what." />

	<div class="px-4 pb-12 sm:px-8">
		<div class="mb-4 flex w-fit rounded-lg border border-border p-0.5">
			<button class="rounded-md px-3 py-1.5 text-xs font-medium {tab === 'status' ? 'bg-accent text-foreground shadow-surface' : 'text-muted-foreground'}" onclick={() => (tab = 'status')}>Ups and downs</button>
			<button class="rounded-md px-3 py-1.5 text-xs font-medium {tab === 'changes' ? 'bg-accent text-foreground shadow-surface' : 'text-muted-foreground'}" onclick={() => (tab = 'changes')}>Changes</button>
		</div>

		<div class="card divide-y divide-border">
			{#if tab === 'status'}
				{#each data.events as e (e.id)}
					{@const Icon = statusIcon[e.to] ?? CircleHelp}
					<div class="flex items-start gap-3 px-4 py-2.5">
						<Icon class="mt-0.5 size-4 shrink-0 {statusTone[e.to] ?? 'text-muted-foreground'}" />
						<div class="min-w-0 flex-1">
							<p class="text-[0.8125rem]">
								<a class="font-medium hover:underline" href="/m/{e.monitorId}">{e.monitorName}</a>
								<span class={statusTone[e.to] ?? 'text-muted-foreground'}>{STATUS_LABEL[e.to].toLowerCase()}</span>
								{#if e.to === 'up' && e.from === 'down' && e.durationS}<span class="text-muted-foreground"> after {span(e.durationS)}</span>{/if}
							</p>
							{#if e.message && e.to !== 'up'}<p class="truncate font-mono text-[0.6875rem] text-muted-foreground">{e.message}</p>{/if}
						</div>
						<span class="shrink-0 text-xs text-muted-foreground" title={dateTime(e.at)}>{ago(e.at)}</span>
					</div>
				{:else}
					<EmptyState icon={History} title="Nothing has changed yet" body="When something goes down or comes back, it shows up here." />
				{/each}
			{:else}
				{#each data.activity as a (a.id)}
					{@const m = meta(a.action)}
					<div class="flex items-start gap-3 px-4 py-2.5">
						<m.icon class="mt-0.5 size-4 shrink-0 {m.tone ?? 'text-muted-foreground'}" />
						<div class="min-w-0 flex-1">
							<p class="text-[0.8125rem]"><span class="font-medium">{m.label}</span>{#if a.target} <span>{a.target}</span>{/if}</p>
							<p class="truncate text-xs text-muted-foreground">{[a.actor, a.detail].filter(Boolean).join(' · ')}</p>
						</div>
						<span class="shrink-0 text-xs text-muted-foreground" title={dateTime(a.at)}>{ago(a.at)}</span>
					</div>
				{:else}
					<EmptyState icon={History} title="No changes yet" />
				{/each}
			{/if}
		</div>
	</div>
</div>
