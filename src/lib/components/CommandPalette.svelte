<script lang="ts">
	import { goto } from '$app/navigation';
	import { Activity, BellRing, CalendarClock, CornerDownLeft, History, LayoutTemplate, Moon, Plug, Plus, Search, Settings } from '@lucide/svelte';
	import type { Component } from 'svelte';
	import KindIcon from './KindIcon.svelte';
	import StatusDot from './StatusDot.svelte';
	import { api } from '#lib/client/api.ts';
	import { session, setTheme, theme } from '#lib/client/state.svelte.ts';
	import { target } from '#lib/monitors.ts';
	import type { Monitor, MonitorKind, MonitorStatus } from '#lib/types.ts';

	type Item = { id: string; label: string; hint?: string; icon?: Component; kind?: MonitorKind; status?: MonitorStatus; run: () => void };

	let open = $state(false);
	let query = $state('');
	let index = $state(0);
	let input = $state<HTMLInputElement>();
	let dialog: HTMLDialogElement;
	let monitors = $state<Monitor[]>([]);

	// The monitors, fetched each time the palette opens.
	$effect(() => {
		if (!open) return;
		api.get<{ monitors: Monitor[] }>('/api/monitors').then((r) => (monitors = r.monitors)).catch(() => {});
	});

	const editor = $derived(session.viewer?.role === 'admin' || session.viewer?.role === 'member');

	const pages = $derived.by((): Item[] => [
		...(editor ? [{ id: 'add', label: 'Add a monitor', icon: Plus, run: () => goto('/?add') }] : []),
		{ id: 'monitors', label: 'Monitors', icon: Activity, run: () => goto('/') },
		{ id: 'down', label: "What's down", icon: Activity, run: () => goto('/?status=down') },
		{ id: 'connections', label: 'Connections', icon: Plug, run: () => goto('/connections') },
		{ id: 'notifications', label: 'Notifications', icon: BellRing, run: () => goto('/notifications') },
		{ id: 'maintenance', label: 'Maintenance', icon: CalendarClock, run: () => goto('/maintenance') },
		{ id: 'status-pages', label: 'Status pages', icon: LayoutTemplate, run: () => goto('/status-pages') },
		{ id: 'activity', label: 'Activity', icon: History, run: () => goto('/activity') },
		{ id: 'settings', label: 'Settings', icon: Settings, run: () => goto('/settings') },
		{ id: 'theme', label: theme.value === 'dark' ? 'Light theme' : 'Dark theme', icon: Moon, run: () => setTheme(theme.value === 'dark' ? 'light' : 'dark') }
	]);

	const filtered = $derived.by((): Item[] => {
		const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
		const match = (s: string) => words.every((w) => s.toLowerCase().includes(w));
		const ms = monitors
			.filter((m) => !m.goneAt && (!words.length ? false : match(`${m.name} ${target(m)} ${m.tags.join(' ')}`)))
			.slice(0, 12)
			.map((m): Item => ({ id: `m:${m.id}`, label: m.name, hint: target(m), kind: m.kind, status: m.status, run: () => goto(`/m/${m.id}`) }));
		const ps = pages.filter((p) => !words.length || match(p.label));
		const out = [...ms, ...ps];
		if (words.length) out.push({ id: 'search', label: `Filter monitors by “${query.trim()}”`, icon: Search, run: () => goto(`/?q=${encodeURIComponent(query.trim())}`) });
		return out;
	});

	$effect(() => {
		void query;
		index = 0;
	});

	$effect(() => {
		if (open && !dialog.open) {
			dialog.showModal();
			query = '';
			queueMicrotask(() => input?.focus());
		} else if (!open && dialog.open) dialog.close();
	});

	function run(it: Item | undefined) {
		if (!it) return;
		open = false;
		it.run();
	}

	function onkeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
			e.preventDefault();
			open = !open;
		}
	}

	function onInputKey(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			index = Math.min(filtered.length - 1, index + 1);
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			index = Math.max(0, index - 1);
		} else if (e.key === 'Enter') {
			e.preventDefault();
			run(filtered[index]);
		}
	}
</script>

<svelte:window {onkeydown} />

<dialog
	bind:this={dialog}
	onclose={() => (open = false)}
	onclick={(e) => e.target === dialog && (open = false)}
	class="m-auto mt-[12vh] w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-border bg-card p-0 text-card-foreground shadow-surface-lg backdrop:bg-black/50 backdrop:backdrop-blur-sm"
>
	{#if open}
		<div class="flex items-center gap-2.5 border-b border-border px-4">
			<Search class="size-4 text-muted-foreground" />
			<input bind:this={input} bind:value={query} onkeydown={onInputKey} class="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/70" placeholder="Find a monitor, or jump to a page…" />
			<span class="kbd">esc</span>
		</div>
		<ul class="max-h-[50vh] overflow-y-auto p-1.5">
			{#each filtered as it, i (it.id)}
				<li>
					<button
						class="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-[0.8125rem] {i === index ? 'bg-accent text-foreground' : 'text-muted-foreground'}"
						onmouseenter={() => (index = i)}
						onclick={() => run(it)}
					>
						{#if it.status}<StatusDot status={it.status} />{/if}
						{#if it.kind}<KindIcon kind={it.kind} />{:else if it.icon}<it.icon class="size-4 shrink-0" />{/if}
						<span class="truncate font-medium text-foreground">{it.label}</span>
						{#if it.hint}<span class="truncate text-xs">{it.hint}</span>{/if}
						{#if i === index}<CornerDownLeft class="ml-auto size-3.5 shrink-0" />{/if}
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</dialog>
