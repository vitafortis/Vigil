<script lang="ts">
	/**
	 * Vigil: a brazier kept burning through the night, drawn like the rest of the family (a dark
	 * tile, a ring in the brand colour, a white mark, one amber accent). The flame flickers, its
	 * core licks at a different pace and now and then a spark rises; still when `still`, or when
	 * motion is turned off. static/favicon.svg and docs/logo.svg are the still frame.
	 */
	let { size = 28, still = false }: { size?: number; still?: boolean } = $props();
	// Gradient ids must be unique per instance; the logo appears more than once on some pages.
	const id = $props.id();
</script>

<svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" class="shrink-0" class:still>
	<defs>
		<linearGradient id="{id}-bg" x1="0" y1="0" x2="1" y2="1">
			<stop offset="0" stop-color="#2a1f0e" />
			<stop offset="1" stop-color="#130d05" />
		</linearGradient>
	</defs>
	<rect width="32" height="32" rx="8" fill="url(#{id}-bg)" />
	<rect x="0.5" y="0.5" width="31" height="31" rx="7.5" fill="none" stroke="#f0a92e" stroke-opacity="0.25" />
	<circle cx="16" cy="16" r="10" fill="none" stroke="#f0a92e" stroke-opacity="0.5" stroke-width="1.6" />
	<!-- scaled down so the brazier sits inside the ring -->
	<g transform="translate(16 16.2) scale(.82) translate(-16 -16)">
		<circle class="spark" cx="17.6" cy="9.6" r="0.6" fill="#f5b13d" />
		<path
			class="flame"
			d="M16 7.6c.6 2.2 2.5 3.4 3.5 5.3 1 1.8.9 3.9-.2 5.5h-6.6c-1.1-1.6-1.2-3.7-.2-5.4.5-.8 1.05-1.4 1.6-2 .35.9.85 1.5 1.5 1.85-.2-1.8-.1-3.5.4-5.25Z"
			fill="#f5b13d"
		/>
		<path class="core" d="M16 13c.4 1.2 1.9 2.1 1.9 3.8 0 .6-.15 1.1-.4 1.6h-3c-.25-.5-.4-1-.4-1.6 0-1 .5-1.6 1-2.1.15.45.4.75.7.9-.05-1 .05-1.85.2-2.6Z" fill="#fff4dc" />
		<!-- the brazier -->
		<path d="M10.2 18.4h11.6c-.4 2.3-2.5 3.8-5.8 3.8s-5.4-1.5-5.8-3.8Z" fill="#fff" />
		<path d="M13.4 22.1 12.3 24.4M18.6 22.1l1.1 2.3" stroke="#fff" stroke-width="1.5" stroke-linecap="round" />
	</g>
</svg>

<style>
	/* Both rise from the bowl's rim, so the flame never lifts off it. */
	.flame {
		transform-origin: 16px 18.4px;
		animation: flicker 2.3s ease-in-out infinite;
	}
	.core {
		transform-origin: 16px 18.4px;
		animation: lick 1.3s ease-in-out infinite;
	}
	.spark {
		opacity: 0;
		animation: rise 3.4s ease-out infinite 0.8s;
	}
	@keyframes flicker {
		0%,
		100% {
			transform: scale(1, 1) skewX(0deg);
		}
		20% {
			transform: scale(0.97, 1.06) skewX(-2deg);
		}
		45% {
			transform: scale(1.03, 0.95) skewX(1.5deg);
		}
		70% {
			transform: scale(0.98, 1.04) skewX(2.5deg);
		}
	}
	@keyframes lick {
		0%,
		100% {
			transform: scale(1, 1);
			opacity: 1;
		}
		35% {
			transform: scale(0.88, 1.12) skewX(3deg);
			opacity: 0.85;
		}
		65% {
			transform: scale(1.06, 0.92) skewX(-2deg);
		}
	}
	@keyframes rise {
		0% {
			opacity: 0;
			transform: translate(0, 1px);
		}
		10% {
			opacity: 1;
		}
		45%,
		100% {
			opacity: 0;
			transform: translate(1.4px, -4px);
		}
	}
	.still .flame,
	.still .core,
	.still .spark {
		animation: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.flame,
		.core,
		.spark {
			animation: none;
		}
	}
</style>
