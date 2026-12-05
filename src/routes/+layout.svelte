<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import { goto, invalidateAll } from '$app/navigation';
	import { Activity, BellRing, CalendarClock, History, LayoutTemplate, LogOut, Menu, Moon, PanelLeftClose, PanelLeftOpen, Plug, Plus, Settings, Sun, X } from '@lucide/svelte';
	import Logo from '#lib/components/Logo.svelte';
	import Toaster from '#lib/components/Toaster.svelte';
	import ConfirmHost from '#lib/components/ConfirmHost.svelte';
	import CommandPalette from '#lib/components/CommandPalette.svelte';
	import { api } from '#lib/client/api.ts';
	import { session, setTheme, theme } from '#lib/client/state.svelte.ts';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	$effect.pre(() => {
		session.viewer = data.viewer;
	});

	$effect(() => {
		theme.value = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
	});

	// Sign-in, setup and public status pages stand alone.
	const bare = $derived(['/login', '/setup'].includes(page.url.pathname) || page.url.pathname.startsWith('/status/') || !data.viewer);

	let collapsed = $state(false);
	let drawer = $state(false);

	$effect(() => {
		void page.url.pathname;
		drawer = false;
	});

	// Live: the pages that show status refresh every few seconds while the tab is visible.
	const live = $derived(page.url.pathname === '/' || page.url.pathname.startsWith('/m/') || page.url.pathname.startsWith('/connections'));
	$effect(() => {
		if (!live || bare) return;
		const t = setInterval(() => document.visibilityState === 'visible' && invalidateAll(), data.sources.some((s) => s.syncing) ? 2500 : 8000);
		return () => clearInterval(t);
	});

	// The tab says when something's down, so a background tab still tells you.
	const title = $derived(data.counts.down ? `(${data.counts.down} down) Vigil` : 'Vigil');

	const nav = $derived([
		{ href: '/', label: 'Monitors', icon: Activity, count: data.counts.down },
		{ href: '/connections', label: 'Connections', icon: Plug, count: 0 },
		{ href: '/notifications', label: 'Notifications', icon: BellRing, count: 0 },
		{ href: '/maintenance', label: 'Maintenance', icon: CalendarClock, count: 0 },
		{ href: '/status-pages', label: 'Status pages', icon: LayoutTemplate, count: 0 },
		{ href: '/activity', label: 'Activity', icon: History, count: 0 },
		{ href: '/settings', label: 'Settings', icon: Settings, count: 0 }
	]);

	async function logout() {
		const r = await api.post<{ redirect: string | null }>('/api/auth/logout');
		if (r.redirect) location.href = r.redirect;
		else goto('/login');
	}

	function onkeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.key === 'b') {
			e.preventDefault();
			collapsed = !collapsed;
		}
	}
</script>

<svelte:head>
	<title>{title}</title>
</svelte:head>

<svelte:window {onkeydown} />

{#snippet sidebar(compact: boolean)}
	<div class="flex h-14 items-center gap-2.5 px-3.5">
		<a href="/" class="flex items-center gap-2.5">
			<Logo size={26} />
			{#if !compact}<span class="text-[0.9375rem] font-semibold tracking-tight">Vigil</span>{/if}
		</a>
		{#if drawer}
			<button class="btn btn-ghost btn-icon btn-sm ml-auto" aria-label="Close menu" onclick={() => (drawer = false)}><X /></button>
		{/if}
	</div>

	<nav class="space-y-0.5 px-2">
		{#each nav as item (item.href)}
			{@const active = item.href === '/' ? page.url.pathname === '/' || page.url.pathname.startsWith('/m/') : page.url.pathname.startsWith(item.href)}
			<a
				href={item.href}
				title={item.label}
				class="relative flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[0.8125rem] font-medium transition-colors {active
					? 'bg-accent text-foreground shadow-surface'
					: 'text-muted-foreground hover:bg-accent/70 hover:text-foreground'}"
			>
				{#if active}<span class="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-full bg-primary"></span>{/if}
				<item.icon class="size-4 shrink-0" />
				{#if !compact}{item.label}{/if}
				{#if item.count}
					<span class={compact ? 'pip pip-danger absolute -top-0.5 right-0.5 size-2' : 'badge badge-danger ml-auto h-4 rounded-full px-1.5 text-[0.625rem] font-semibold tabular-nums'}>{compact ? '' : item.count}</span>
				{/if}
			</a>
		{/each}
	</nav>

	{#if !compact}
		<div class="mt-5 flex items-center justify-between px-4 pb-1.5">
			<span class="text-[0.6875rem] font-semibold tracking-wider text-muted-foreground/80 uppercase">Connections</span>
			{#if data.viewer?.role === 'admin'}
				<a href="/connections?add" class="grid size-5 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground" title="Connect Pangolin or Arcane" aria-label="Add a connection"><Plus class="size-3.5" /></a>
			{/if}
		</div>
	{:else}
		<div class="mt-4"></div>
	{/if}

	<div class="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pt-0.5 pb-2">
		{#each data.sources as s (s.id)}
			{@const tone = s.syncing ? 'pip-primary animate-pulse' : s.status === 'ok' ? (s.counts.down ? 'pip-danger' : 'pip-success') : s.status === 'error' ? 'pip-danger' : ''}
			<a
				href="/?source={s.id}"
				title={s.name}
				class="flex items-center gap-2.5 rounded-lg px-2.5 text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground {compact ? 'h-8 justify-center' : 'py-1.5'}"
			>
				<span class="grid size-5 shrink-0 place-items-center rounded bg-muted text-[0.625rem] font-bold uppercase {s.kind === 'pangolin' ? 'text-primary' : 'text-info'}">{s.kind[0]}</span>
				{#if !compact}
					<span class="min-w-0 flex-1">
						<span class="block truncate text-[0.8125rem]">{s.name}</span>
						<span class="block truncate text-[0.6875rem] text-muted-foreground/80">
							{#if s.status === 'error'}<span class="text-danger">Can't reach it</span>{:else}{s.counts.monitors} watched{#if s.counts.down}{' · '}<span class="text-danger">{s.counts.down} down</span>{/if}{#if s.counts.waiting}{` · ${s.counts.waiting} new`}{/if}{/if}
						</span>
					</span>
					<span class="pip {tone}"></span>
				{/if}
			</a>
		{:else}
			{#if !compact && data.viewer?.role === 'admin'}
				<a href="/connections?add" class="block w-full rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground hover:border-primary/50 hover:text-foreground">
					Connect Pangolin or Arcane<br />to find what to watch.<br /><span class="text-primary">Add one →</span>
				</a>
			{/if}
		{/each}
	</div>

	{#if data.viewer && data.auth === 'authenticated' && !compact}
		<a href="/settings#account" title="My account" class="flex items-center gap-2.5 border-t border-border px-3 py-2.5 transition-colors hover:bg-accent/60">
			<span class="grid size-7 shrink-0 place-items-center rounded-full bg-primary-soft text-[0.6875rem] font-semibold text-primary uppercase">
				{(data.viewer.name ?? data.viewer.email).slice(0, 1)}
			</span>
			<div class="min-w-0 flex-1">
				<p class="truncate text-xs font-medium">{data.viewer.name ?? data.viewer.email}</p>
				{#if data.viewer.name}<p class="truncate text-[0.6875rem] text-muted-foreground">{data.viewer.email}</p>{/if}
			</div>
		</a>
	{/if}
	<div class="flex items-center gap-1 border-t border-border p-2 {compact ? 'flex-col' : ''}">
		<button class="btn btn-ghost btn-icon btn-sm max-md:hidden" title="Toggle sidebar (⌘B)" onclick={() => (collapsed = !collapsed)}>
			{#if compact}<PanelLeftOpen />{:else}<PanelLeftClose />{/if}
		</button>
		<button class="btn btn-ghost btn-icon btn-sm" title="Toggle theme" onclick={() => setTheme(theme.value === 'dark' ? 'light' : 'dark')}>
			{#if theme.value === 'dark'}<Sun />{:else}<Moon />{/if}
		</button>
		{#if !compact}
			<span class="ml-1 truncate font-mono text-[0.6875rem] text-muted-foreground/70" title="Vigil version">v{data.version}</span>
		{/if}
		{#if data.auth === 'authenticated'}
			<button class="btn btn-ghost btn-icon btn-sm {compact ? '' : 'ml-auto'}" title="Sign out" onclick={logout}><LogOut /></button>
		{/if}
	</div>
{/snippet}

{#if bare}
	{@render children()}
{:else}
	<div class="flex h-dvh overflow-hidden">
		<aside class="flex shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200 max-md:hidden {collapsed ? 'w-14' : 'w-64'}">
			{@render sidebar(collapsed)}
		</aside>

		{#if drawer}
			<button class="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm md:hidden" aria-label="Close menu" onclick={() => (drawer = false)}></button>
			<aside class="fixed inset-y-0 left-0 z-50 flex w-72 flex-col border-r border-border bg-surface shadow-surface-lg md:hidden">
				{@render sidebar(false)}
			</aside>
		{/if}

		<div class="flex min-w-0 flex-1 flex-col">
			<header class="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-surface px-3 md:hidden">
				<button class="btn btn-ghost btn-icon btn-sm" aria-label="Menu" onclick={() => (drawer = true)}><Menu /></button>
				<a href="/" class="flex items-center gap-2"><Logo size={22} /><span class="text-sm font-semibold tracking-tight">Vigil</span></a>
				{#if data.counts.down}<a href="/?status=down" class="badge badge-danger ml-auto">{data.counts.down} down</a>{/if}
			</header>
			<main class="relative min-h-0 min-w-0 flex-1 overflow-hidden">
				{@render children()}
			</main>
		</div>
	</div>
	<!-- ⌘K / Ctrl+K: jump to a monitor or page. -->
	<CommandPalette />
{/if}

<Toaster />
<ConfirmHost />
