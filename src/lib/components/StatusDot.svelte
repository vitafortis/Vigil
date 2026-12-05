<script lang="ts">
	import type { MonitorStatus } from '#lib/types.ts';
	import { STATUS_LABEL } from '#lib/monitors.ts';

	/** A monitor's status as a dot; down pulses. The label is its title, for color-blind eyes and screen readers. */
	let { status, class: cls = '' }: { status: MonitorStatus; class?: string } = $props();
	// A see-through fill with a strong edge (.pip), like the badges and buttons.
	const tone: Record<MonitorStatus, string> = {
		up: 'pip-success',
		down: 'pip-danger',
		partial: 'pip-warning',
		pending: 'pip-warning',
		maintenance: 'pip-info',
		paused: 'opacity-60',
		unknown: ''
	};
</script>

<span class="relative inline-flex size-2.5 shrink-0 {cls}" title={STATUS_LABEL[status]} role="img" aria-label={STATUS_LABEL[status]}>
	{#if status === 'down'}<span class="absolute inset-0 animate-ping rounded-full bg-danger/30"></span>{/if}
	<span class="pip relative {tone[status]}"></span>
</span>
