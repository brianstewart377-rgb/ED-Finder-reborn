// Every icon the site uses, each from a file of its own.
//
// Components go on writing `import { Copy } from '@lucide/svelte'`, and
// vite.config.ts sends that here. The package's own index names some 1,900
// icons, and every build and every test file read all of them to use 37: one
// test file took 35 s and now takes 15, with 380 MB less memory.
//
// A new icon needs a line here; icons.test.ts says so when one is missing.
export { default as ArrowDown } from '@lucide/svelte/icons/arrow-down';
export { default as ArrowDownUp } from '@lucide/svelte/icons/arrow-down-up';
export { default as ArrowLeft } from '@lucide/svelte/icons/arrow-left';
export { default as ArrowUp } from '@lucide/svelte/icons/arrow-up';
export { default as Bookmark } from '@lucide/svelte/icons/bookmark';
export { default as CalendarDays } from '@lucide/svelte/icons/calendar-days';
export { default as Camera } from '@lucide/svelte/icons/camera';
export { default as ChartBarStacked } from '@lucide/svelte/icons/chart-bar-stacked';
export { default as Check } from '@lucide/svelte/icons/check';
export { default as ChevronLeft } from '@lucide/svelte/icons/chevron-left';
export { default as ChevronRight } from '@lucide/svelte/icons/chevron-right';
export { default as CircleAlert } from '@lucide/svelte/icons/circle-alert';
export { default as CircleQuestionMark } from '@lucide/svelte/icons/circle-question-mark';
export { default as Columns3 } from '@lucide/svelte/icons/columns-3';
export { default as Container } from '@lucide/svelte/icons/container';
export { default as Copy } from '@lucide/svelte/icons/copy';
export { default as ExternalLink } from '@lucide/svelte/icons/external-link';
export { default as Flag } from '@lucide/svelte/icons/flag';
export { default as Hourglass } from '@lucide/svelte/icons/hourglass';
export { default as House } from '@lucide/svelte/icons/house';
export { default as Layers } from '@lucide/svelte/icons/layers';
export { default as Lightbulb } from '@lucide/svelte/icons/lightbulb';
export { default as ListOrdered } from '@lucide/svelte/icons/list-ordered';
export { default as Lock } from '@lucide/svelte/icons/lock';
export { default as LogIn } from '@lucide/svelte/icons/log-in';
export { default as LogOut } from '@lucide/svelte/icons/log-out';
export { default as Map } from '@lucide/svelte/icons/map';
export { default as MapPin } from '@lucide/svelte/icons/map-pin';
export { default as Package } from '@lucide/svelte/icons/package';
export { default as PackageCheck } from '@lucide/svelte/icons/package-check';
export { default as PanelLeftClose } from '@lucide/svelte/icons/panel-left-close';
export { default as Pencil } from '@lucide/svelte/icons/pencil';
export { default as Plus } from '@lucide/svelte/icons/plus';
export { default as Redo2 } from '@lucide/svelte/icons/redo-2';
export { default as Route } from '@lucide/svelte/icons/route';
export { default as Rows3 } from '@lucide/svelte/icons/rows-3';
export { default as Search } from '@lucide/svelte/icons/search';
export { default as ShoppingCart } from '@lucide/svelte/icons/shopping-cart';
export { default as Split } from '@lucide/svelte/icons/split';
export { default as Star } from '@lucide/svelte/icons/star';
export { default as Timer } from '@lucide/svelte/icons/timer';
export { default as Trash2 } from '@lucide/svelte/icons/trash-2';
export { default as TriangleAlert } from '@lucide/svelte/icons/triangle-alert';
export { default as Undo2 } from '@lucide/svelte/icons/undo-2';
export { default as UserRound } from '@lucide/svelte/icons/user-round';
export { default as Users } from '@lucide/svelte/icons/users';
export { default as X } from '@lucide/svelte/icons/x';
