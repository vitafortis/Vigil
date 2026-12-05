<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { CircleAlert, CircleCheck, Moon, Sun, Wrench } from '@lucide/svelte';
	import Logo from '#lib/components/Logo.svelte';
	import { setTheme, theme } from '#lib/client/state.svelte.ts';
	import { dateTime, pct, span, until } from '#lib/client/format.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	$effect(() => {
		theme.value = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
		const t = setInterval(() => document.visibilityState === 'visible' && invalidateAll(), 60_000);
		return () => clearInterval(t);
	});

	const banner = $derived(
		{
			ok: { text: 'All systems up', cls: 'border-success/30 bg-success/10 text-success', icon: CircleCheck },
			partial: { text: 'Some systems are down', cls: 'border-danger/30 bg-danger/10 text-danger', icon: CircleAlert },
			major: { text: 'Everything is down', cls: 'border-danger/30 bg-danger/10 text-danger', icon: CircleAlert },
			maintenance: { text: 'Maintenance under way', cls: 'border-info/30 bg-info/10 text-info', icon: Wrench }
		}[data.overall]
	);

	/** 90 slots, one per day, oldest first; days without checks are blank. */
	function slots(days: { day: number; share: number | null }[]) {
		const by = new Map(days.map((d) => [d.day, d.share]));
		return Array.from({ length: 90 }, (_, i) => {
			const day = data.since + i * 86400_000;
			return { day, share: by.has(day) ? by.get(day)! : null };
		});
	}
	const tone = (s: number | null) => (s === null ? 'tick-none h-[40%]' : s >= 0.999 ? 'tick-up h-[70%]' : s >= 0.95 ? 'tick-pending h-[85%]' : 'tick-down h-full');
	const word = { up: 'Up', down: 'Down', partial: 'Partly down', maintenance: 'Maintenance', unknown: '—' } as const;
	const dot = { up: 'pip-success', down: 'pip-danger', partial: 'pip-warning', maintenance: 'pip-info', unknown: '' } as const;
	let hover = $state<{ id: string; i: number; day: number; share: number | null } | null>(null);
</script>

<svelte:head><title>{data.page.title}</title></svelte:head>

<div class="min-h-dvh bg-background">
	<div class="glow-top pointer-events-none absolute inset-x-0 top-0 h-72"></div>
	<div class="relative mx-auto max-w-3xl px-4 py-10 sm:py-14">
		<header class="flex items-center gap-3">
			<h1 class="min-w-0 flex-1 text-2xl font-semibold tracking-tight">{data.page.title}</h1>
			<button class="btn btn-ghost btn-icon btn-sm" title="Toggle theme" onclick={() => setTheme(theme.value === 'dark' ? 'light' : 'dark')}>{#if theme.value === 'dark'}<Sun />{:else}<Moon />{/if}</button>
		</header>
		{#if data.page.description}<p class="mt-2 text-sm whitespace-pre-line text-muted-foreground">{data.page.description}</p>{/if}

		<div class="mt-6 flex items-center gap-3 rounded-xl border px-4 py-3.5 text-[0.9375rem] font-medium {banner.cls}">
			<banner.icon class="size-5" />{banner.text}
		</div>

		{#each data.maintenance as w (w.title)}
			<div class="card mt-3 flex items-center gap-3 px-4 py-3 text-[0.8125rem]">
				<Wrench class="size-4 shrink-0 text-info" />
				<span class="flex-1">{w.title}</span>
				<span class="text-xs text-muted-foreground">{w.active ? (w.end ? `until ${dateTime(w.end)}` : 'now') : `starts ${until(w.nextStart)}`}</span>
			</div>
		{/each}

		{#each data.groups as g, gi (gi)}
			<section class="mt-8">
				{#if g.name}<h2 class="mb-3 text-[0.8125rem] font-semibold tracking-wide text-muted-foreground uppercase">{g.name}</h2>{/if}
				<div class="card divide-y divide-border">
					{#each g.monitors as m (m.id)}
						<div class="px-4 py-3.5">
							<div class="flex items-center gap-2.5">
								<span class="pip {dot[m.status]}"></span>
								<span class="min-w-0 flex-1 truncate text-[0.875rem] font-medium">{m.name}</span>
								{#if m.latencyMs != null}<span class="text-xs text-muted-foreground tabular-nums">{m.latencyMs} ms</span>{/if}
								<span class="text-xs font-medium {m.status === 'down' ? 'text-danger' : m.status === 'partial' ? 'text-warning' : m.status === 'maintenance' ? 'text-info' : 'text-muted-foreground'}">{word[m.status]}</span>
							</div>
							<div class="relative mt-2.5" onpointerleave={() => (hover = null)} role="img" aria-label="{m.name}: {pct(m.uptime)} up over 90 days">
								<div class="flex h-7 items-end gap-[2px]">
									{#each slots(m.days) as s, i (s.day)}
										<span role="img" aria-label="{new Date(s.day).toDateString()}: {s.share === null ? 'no data' : pct(s.share)}" class="tick min-w-[2px] flex-1 {tone(s.share)}" onpointerenter={() => (hover = { id: m.id, i, ...s })}></span>
									{/each}
								</div>
								{#if hover?.id === m.id}
									<div class="pointer-events-none absolute bottom-full z-10 mb-1.5 w-max -translate-x-1/2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[0.6875rem] shadow-surface-lg" style="left: clamp(60px, {((hover.i + 0.5) / 90) * 100}%, calc(100% - 60px))">
										<p class="font-semibold">{hover.share === null ? 'No data' : `${pct(hover.share)} up`}</p>
										<p class="text-muted-foreground">{new Date(hover.day).toLocaleDateString(undefined, { dateStyle: 'medium' })}</p>
									</div>
								{/if}
								<div class="mt-1.5 flex justify-between text-[0.6875rem] text-muted-foreground">
									<span>90 days ago</span><span class="font-medium text-foreground/80">{pct(m.uptime)} up</span><span>Today</span>
								</div>
							</div>
						</div>
					{/each}
				</div>
			</section>
		{/each}

		{#if data.incidents.length}
			<section class="mt-8">
				<h2 class="mb-3 text-[0.8125rem] font-semibold tracking-wide text-muted-foreground uppercase">Past two weeks</h2>
				<div class="card divide-y divide-border">
					{#each data.incidents as e (e.id)}
						<p class="px-4 py-2.5 text-[0.8125rem]">
							<span class="font-medium {e.to === 'down' ? 'text-danger' : e.to === 'partial' ? 'text-warning' : 'text-success'}">{e.name} {e.to === 'down' ? 'went down' : e.to === 'partial' ? 'went partly down' : `recovered${e.durationS ? ` after ${span(e.durationS)}` : ''}`}</span>
							<span class="text-xs text-muted-foreground"> · {dateTime(e.at)}</span>
						</p>
					{/each}
				</div>
			</section>
		{/if}

		<footer class="mt-10 flex items-center justify-center gap-2 text-xs text-muted-foreground">
			<Logo size={16} still /><span>Watched by Vigil · updated {new Date(data.updatedAt).toLocaleTimeString(undefined, { timeStyle: 'short' })}</span>
		</footer>
	</div>
</div>
