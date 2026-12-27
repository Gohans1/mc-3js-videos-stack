# Index of anomalyco/blood issues

A map for the duplicate check, built from every issue and pull request fetched between 22:12 and 22:19 UTC on 24 December 2026: 2,101 issues and 2,556 pull requests, #1 to #4663. Every number and mark below is from that fetch. `_guide.md` says how to use it.

How it was read: every issue title; every issue closed as not planned or duplicate; the maintainers' comments that carry a decision; full threads where one mattered. Most bodies and most pull requests were searched, not read. A number here is a place to look, not proof that two problems are the same.

## The numbers

| | Issues | Closed as completed |
|---|---|---|
| All | 2,101 (1,478 open) | 590 (28%) |
| Label `bug` | 1,383 | 515 (37%) |
| Label `enhancement` | 638 | 34 (5%) |
| Label `documentation` | 59 | 31 (53%) |
| "Windows" in the title | 150 | 38 (25%) |
| "Patch" in the title | 195 | 67 (34%) |

Of the completed ones, half were closed within 2.9 hours. A closed issue usually means a fix on `dev`, not in a release. Another 17 were closed as duplicate and 16 as not planned.

## Planned: do not file

Sources: `docs/lexicon.md`, `docs/blood-style.md`, `docs/guide/traps.md`, `docs/guide/naming.md`, and the threads named. Open pull request #4765 would merge the first two into `docs/style.md`.

- **Renames and API shape:** `get`, `find` and `pop` returning `Option`; retiring `get_view`, `get_cloned`, `lookup`, `_opt` and `_view` names; `cap()` to `capacity()`; copying `as_str` and `as_str_view`; `std.json.Bad` to `Error`; `trimmed`, `sorted`, `reversed`; removal of `Vec.*_linear`; derive attribute names; one shared vocabulary for `ui` and `tui`.
- **Language:** items private by default and child-namespace privacy; compiler-enforced `<pkg>.internal`; `@thread_pinned`; `Duration` in the prelude; `std.ops` traits; non-null `std.ffi.Ptr`; stored closures that capture; static `Vec` constants.
- **Left out on purpose:** imports, `dyn`, associated types, generic trait methods, `as` casts, arithmetic overloads, range and slice patterns, `Vec.iter`.
- **Documented Windows limits:** no toolchain install or default, no daemon, no `staticlib`. iOS and similar targets are `staticlib` only, WASI has only `Stdio`, and wasm has one thread.
- **Waiting for a roadmap or API review:** #1132 (approved, pull request #3509) #1162 #1166 #1182 #1204 #1275 #1276 #1277 #1318 #1319 #1345 #1423 #1442 #1445 #1446 #1454 #1461 #1463 #1470 #1471 #1472 #1478 #1479 #1481 #1482 #1487 #1501 #1502 #1503 #1505 #1508 #1509 #1518 #2510 #2511 #2512. New evidence belongs in a comment there, which is the owner's call.

## Refused, corrected or deliberate

| Issue | Reason |
|---|---|
| #2270, #2271 | The author closed them: an AI had posted them before the person had read them. Both came back after review as #2324 and #2325. |
| #2131 | The claimed off-by-one was wrong. A maintainer traced the loop and pointed to an existing test. |
| #209 | Did not reproduce. The project lacked the caps and grants. |
| #1769 | Blood matched SQLite 3.55.0, its stated target. The reporter had compared with an older `sqlite3`. |
| #2597 | Duplicate of #387, already fixed on `dev`. |
| #2581 | A third-party package already covered it. |
| #137 | An idea with no concrete behaviour. |
| #2, #12, #591 | Noise, wrong project, a donation offer. |
| #13 | `bgrep` follows ripgrep flags, not grep. The README now says so. |
| #25 | Most items were fixed. `bdu -a` follows `dust`, and the `./-dash` paths from `bfd` are a safety measure. |
| #680 | Open. Fences say `rust` on purpose until GitHub can highlight Blood. |
| #959 | Open. The faster integer sort is accepted, but with no new public method on `std.Ord` for now. |
| #1093 | `spin_loop` stays internal for now. More real callers could change that. |
| #1309 | Open, in API review. The null check in `Ptr.read` is deliberate. |
| #1430 | Path segments ending in `%20` or `.` are refused on purpose. Open, in API and security review. |
| #3706 | Open. Needs a decision about the `std.ffi` contract. |

Already reported, found while drafting: #3895 covers the message for `let` without a type ("the literal has no type from its slot"), with a patch.

Duplicates and where they went: #390 #607 #2577 to #105, #942 to #307, #1873 to #278, #1894 to #290, #2278 to #486, #2660 to #187, #3111 to #3108, #3692 to #2996.

Pull requests from outside are not taken. The refusals above apply to an issue that carries a patch too, although a patch in an issue has been welcome (#220).

## What maintainers praise

- An exact cause with proof: the `readelf` output in #59, the root cause and ripgrep comparison in #60.
- A quoted specification: #126.
- Exact numbers with the machine and version: #225, #1202, #1309.
- A check on Windows plus a patch that was run: #220.
- A smaller reproduction for a problem already known: #1114. It was closed as a duplicate, so it belonged in a comment.
- Testing on live `dev`, and links to related issues.

## What they push back on

- Claims that a run would have disproved (#2131).
- A comparison with the wrong upstream version (#1769).
- Two problems in one issue. #1355, #1356 and #1359 had to be split into #2510 to #2512.
- Missing setup: caps, grants, target, clang version (#209).
- They often ask for one more control experiment, such as the same program with the suspect line removed. Supply it up front.

## Already filed from the owner's account

#1824✓ #1827 #1852 #1854 #2359 #2360 #2366 #2368 #2372 #2380 #2383 #2642 #2643✓ #2644 #2803✓ #2814 #2815 #2833 #2888 #2889 #3659

## Posted since 26 December 2026

From the owner's account, by this port and by the ultimate app; `filed.md` of the ultimate app is the shared list. Refreshed 27 December 2026.

- bundle-line-ends: #7438, https://github.com/anomalyco/blood/issues/7438
- provide-failure-hint: #7456, https://github.com/anomalyco/blood/issues/7456
- windows-file-in-use: #7468, https://github.com/anomalyco/blood/issues/7468
- workspace-missing-member: #7474, https://github.com/anomalyco/blood/issues/7474
- check-folder-outside-members: #7482, https://github.com/anomalyco/blood/issues/7482
- storable-fixes-3210: comment on #3210, https://github.com/anomalyco/blood/issues/3210#issuecomment-8092690637
- generic-block-in-mutex: comment on #4489, https://github.com/anomalyco/blood/issues/4489#issuecomment-8092823849
- lint-past-syntax-error: comment on #5673, https://github.com/anomalyco/blood/issues/5673#issuecomment-8092933021
- requires-on-service-op: #7509, https://github.com/anomalyco/blood/issues/7509
- str-truncate: #7518, https://github.com/anomalyco/blood/issues/7518
- manifest-expected-a-constructor: #7524, https://github.com/anomalyco/blood/issues/7524
- docs-ffi-pointer-field: #7529, https://github.com/anomalyco/blood/issues/7529
- own-name-outside-namespace: comment on #4914, https://github.com/anomalyco/blood/issues/4914#issuecomment-8093557813
- for-last-use: comment on #1112, https://github.com/anomalyco/blood/issues/1112#issuecomment-8093674563
- view-escapes-stateful-layer: #7543, https://github.com/anomalyco/blood/issues/7543
- windows-child-output-code-page: #7547, https://github.com/anomalyco/blood/issues/7547
- windows-batch-program-message: #7571, https://github.com/anomalyco/blood/issues/7571
- run-file-without-main: comment on #2412, https://github.com/anomalyco/blood/issues/2412#issuecomment-8094157244
- windows-winget-hint: #7585, https://github.com/anomalyco/blood/issues/7585
- windows-cpu-affinity: #7589, https://github.com/anomalyco/blood/issues/7589
- build-package-name: #7600, https://github.com/anomalyco/blood/issues/7600
- members-linked-folder: comment on #4052, https://github.com/anomalyco/blood/issues/4052#issuecomment-8094657986
- test-target-without-tests: #7608, https://github.com/anomalyco/blood/issues/7608
- path-docs-windows: #7615, https://github.com/anomalyco/blood/issues/7615
- ffi-hint-libc: #7626, https://github.com/anomalyco/blood/issues/7626
- float-literal-advice: #7632, https://github.com/anomalyco/blood/issues/7632
- test-needs-message: #7657, https://github.com/anomalyco/blood/issues/7657
- docs-wyhash: #7664, https://github.com/anomalyco/blood/issues/7664
- export-reserved-name: #7671, https://github.com/anomalyco/blood/issues/7671
- docs-ffi-indirect: #7691, https://github.com/anomalyco/blood/issues/7691
- docs-for-n-bounded-64: #7702, https://github.com/anomalyco/blood/issues/7702
- workspace-member-dependency: #7709, https://github.com/anomalyco/blood/issues/7709
- quote-let-underscore: #7714, https://github.com/anomalyco/blood/issues/7714
- arity-message: #7737, https://github.com/anomalyco/blood/issues/7737
- cross-link-hint: comment on #2296, https://github.com/anomalyco/blood/issues/2296#issuecomment-8096409817
- string-escape-hint: #7754, https://github.com/anomalyco/blood/issues/7754
- conversion-call-hints: comment on #2414, https://github.com/anomalyco/blood/issues/2414#issuecomment-8096678430
- cli-unknown-command-hints: #7767, https://github.com/anomalyco/blood/issues/7767
- foreign-syntax-hints: comment on #5817, https://github.com/anomalyco/blood/issues/5817#issuecomment-8096951795
- js-method-hints: #7804, https://github.com/anomalyco/blood/issues/7804
- guide-errors-topic: #7813, https://github.com/anomalyco/blood/issues/7813
- new-gitignore-outputs: #7818, https://github.com/anomalyco/blood/issues/7818
- windows-large-lists: #7831, https://github.com/anomalyco/blood/issues/7831
- ui-own-3d-child-window: comment on #4127, https://github.com/anomalyco/blood/issues/4127#issuecomment-8098897380
- bloodshot-denoise-dark-colours: bloodshot #238, https://github.com/anomalyco/bloodshot/issues/238
- ui-windows-line-height: #8684, https://github.com/anomalyco/blood/issues/8684
- bloodshot-panorama-mirrored: bloodshot #239, https://github.com/anomalyco/bloodshot/issues/239
- ui-windows-glyph-clip: #8689, https://github.com/anomalyco/blood/issues/8689
- ui-press-lost-on-blur: #8692, https://github.com/anomalyco/blood/issues/8692
- for-over-buf-hint: #8693, https://github.com/anomalyco/blood/issues/8693
- ui-shadow-seam: #8699, https://github.com/anomalyco/blood/issues/8699
- typed-error-binding: comment on #8313, https://github.com/anomalyco/blood/issues/8313#issuecomment-8116137658

## Open issues that an open pull request would close

Written as issue→pull request, from GitHub's own links and from "Closes #…" in the pull request's text. Do not file these again.

114→140 159→197 211→219 239→547 244→406 318→478 373→592 374→1513 375→710 376→763 388→593 389→599 395→611 396→575 408→582 415→586 417→930 437→1530 438→924 441→826 443→541 453→632 459→609 470→737 475→743 477→2875 491→678 517→2003 518→724 535→865 552→698 567→695 568→676 569→723 581→878 588→707 590→729 601→697 645→843 679→793 700→853 719→889 787→1047 788→944 858→1304 859→1015 917→1120 957→1044 968→1293 969→1090 1041→1158 1048→1699 1079→1296 1104→1703 1132→3509 1180→1268 1181→1399 1206→1420 1220→1674 1273→1667 1275→1328 1278→1396 1295→4406 1337→1666 1342→1782 1346→2469 1370→1475 1427→1606 1428→1795 1435→1660 1499→1975 1501→2605 1565→2583 1670→4369 1671→4369 1672→1767 1734→1825 1778→1860 1963→4447 2169→4549 2261→2455 2316→3235 2347→2457 2420→2596 2430→2583 2431→2583 2462→2507 2471→2507 2473→2596 2514→4549 2529→4549 2530→4549 2538→4601 2539→4601 2649→4640 2662→3233 2663→3234 2672→4497 2673→4497 2702→4663 2705→4296 2742→4527 2754→4663 2757→4433 2771→4662 2809→4526 2887→3195 3006→4616 3023→3476 3029→4662 3043→4549 3048→4433 3051→4351 3054→3245 3100→3245 3102→4433 3120→4603 3121→4555 3122→4627 3168→4586 3187→4596 3204→4629 3229→4596 3282→4601 3333→4576 3352→4587 3353→4587 3363→4497 3371→4492 3372→4492 3373→4492 3374→4492 3375→4492 3376→4492 3453→4384 3470→4346 3633→4531 3636→4484 3659→4330 3667→4449 3748→4548 3785→4485 3872→4444 3950→4304 3975→4361 4009→4575 4015→4560 4022→4471 4045→4547 4057→4213 4073→4659 4079→4486 4085→4250 4176→4446 4179→4387 4181→4517 4183→4399 4184→4282 4248→4445 4265→4491 4266→4491 4267→4491 4273→4659 4274→4455 4275→4455 4297→4388 4300→4401 4316→4448 4317→4448 4318→4448 4320→4587 4321→4428 4322→4428 4363→4472 4371→4455 4372→4426 4373→4441 4375→4480 4376→4453 4410→4473 4413→4516 4416→4481 4420→4522 4434→4477 4500→4558 4501→4604 4502→4656 4520→4650 4550→4634 4588→4614 4607→4621

## Topics

`✓` completed, `✗` not planned, `=` duplicate, no mark means open. Topics are sorted by keywords in the title, so an issue can sit in a neighbouring topic. Search before relying on one.

### Windows

- **toolchain, linking, bootstrap, install** (47): 142✓ 144✓ 146✓ 187 214 220 353✓ 553✓ 1162 1442 1470 1471 1472 1668✓ 2071 2077 2108 2122 2276 2669 2685 2702 2705 2754 2757 2766 2772 2782 2783 2788 3032 3034 3036✓ 3038 3048 3099 3102 3145✓ 3200✓ 3315 3697 4129 4298 4299✓ 4301✓ 4501 4504
- **std and tools** (57): 145✓ 354 584✓ 633✓ 994✓ 1065✓ 1423 1776✓ 2034 2111✓ 2126 2383 2420 2451 2473 2492 2504 2660✗ 2675✓ 2688 2698✓ 2741 2755 2771 2776 2777 3030 3031 3080 3101 3129✓ 3400✓ 3401✓ 3415 3461✓ 3463 3467 3468✓ 3469 3471 3472 3536✓ 3538 3539 3610 3696✓ 3970 4274 4275 4297 4365 4371 4374 4500 4502 4503 4583
- **ui and terminal** (46): 160✓ 262✓ 283✓ 350 351 362✓ 437 438 440 808✓ 810✓ 1405✓ 1852 2072 2073 2074 2075 2076 2079 2145 2267 2268 2687 2689 2714 2715 2751 2752 2959 3081 3100 3169 3224 3329✓ 3412✓ 3413✓ 3414✓ 3470 3537 3632 4125 4127 4288 4315 4544 4550

### WebAssembly

- **ui.web and browser** (15): 213✓ 263✓ 328✓ 874✓ 1147✓ 2274 2380 2803✓ 2814 2815 2888 2889 2922 4161 4572
- **compiler and runtime** (47): 260✓ 268✓ 307✓ 319✓ 320✓ 526✓ 654✓ 845✓ 875✓ 942= 1018✓ 1415✓ 1665✓ 1754 1867 1882 2096 2316 2466✓ 2576✓ 2662 2663 2677 2684 2743 2770✓ 2826 2904 2906 2907 2909 2913 2984 3023 3207✓ 3238 3298 3332 3593 3707✓ 3834 4329 4413 4420 4421 4424 4565

### GPU and shaders

- **all** (16): 267 419 420 505 809✓ 812 2270✗ 2271✗ 2324 2325 2550✓ 2572 3342 3502 4570 4598

### Mobile

- **Android** (35): 331✓ 332✓ 335 417 689 751✓ 752✓ 754 759✓ 760✓ 1066✓ 1355✓ 1356✓ 1630✓ 1632✓ 1633 1635✓ 1636 1820 1873= 2051✓ 2305✓ 2389✓ 2510 2511 3268 3269 3381 3390 3453 3796 4072 4073 4074 4273
- **iOS** (8): 513✓ 514✓ 516✓ 519 520 522 2856 3952

### ui

- **other** (60): 105✓ 161✓ 162✓ 168 175 176 179 180 229 329 336✓ 355 486 497 498 499 500 561✓ 686✓ 777 784 797 992✓ 1317 1318 1359✓ 1454 1854 1875✓ 1876✓ 1894= 2175✓ 2249 2277 2278✗ 2368 2486 2512 2553 2637 2827 2833 2859 2927 2939 3155 3158 3340 3341 3348 3569 3659 3939 3940 3951 4260 4339 4425✓ 4463 4571
- **windows, menus, host** (40): 159 163 165 166 167 169 171 502 503 504 782✓ 811✓ 1401✓ 1777✓ 1781= 1913✓ 1914✓ 2354✓ 2369 2371 2483✓ 2488 2617 2690 2727 2728 2929 3248 3250 3274 3631 3682 4085 4131 4132 4258 4259 4344 4434 4568
- **layout, scroll, lists** (20): 164 208 439✓ 485 1319 1390 2173✓ 2242 2355✓ 2359 2459 2591 2636 2864 3949 4204 4341 4342 4343 4569
- **accessibility** (4): 173 352 2485 3000
- **text input, IME, fonts, shaping** (54): 174 330 477 484 487 506 533 540✓ 681✓ 687 745✓ 776 783 2078 2266 2272 2319 2373✓ 2377 2460 2484 2487 2552 2749 2855✓ 2858 2860✓ 2861 2862 2863 2937 2938✓ 3120 3121 3122 3123 3124 3125 3201 3247 3251 3273 3433 3504 3681 3826 3827✓ 3865 3937 3950 4314 4340 4436 4624
- **images, drawing, animation, performance** (8): 1901 2174✓ 2360 2372 3432 3856 3938 3964

### std

- **time, tasks, sync, sim** (25): 270 271 416= 445 570✓ 572✓ 1043✓ 1309 1429✓ 1558 1881 1883 1884 1885✓ 2089 2627 2633 2809 2993 2994 3545 3861✓ 3904 4188✓ 4415
- **fs, paths, process, env, console** (53): 322✓ 370✓ 473✓ 709✓ 796 913✓ 959 1205 1223✓ 1343✓ 1612 1928✓ 1969✓ 2059 2083 2098 2103 2128✓ 2196✓ 2293 2294 2295 2297 2298 2299 2357 2386✓ 2521 2586 2608✓ 2624 2742 2787 2812 2865✓ 2897 2912 2978 2980 2995 2996 3338✓ 3460 3692✗ 3755 3767 3822 4152 4291 4292 4311 4375 4418
- **text, unicode, numbers, formatting** (45): 333 375 376 428✓ 431 462 464 476 493✓ 515 524 528 531 603 604 652 679 801 912✓ 1084✓ 1093✓ 1128 1276 1585 1588 1790✓ 2208 2209 2436 2509 2652 2724 2857 2881 2885 2894 2895 2982 3078 3858 3971 4023 4056 4189 4190✓
- **other** (54): 361✓ 389 407✓ 436✓ 463 530 608✓ 740 780 909✓ 1109✓ 1208✓ 1500 1501 1508 1575 1576 1620 1691✓ 1789✓ 1892 2044 2124 2281 2335✓ 2337✓ 2480✓ 2481✓ 2514 2529 2620 2670 2790 2883 2887 2891 2902 2985 2988 3043 3082 3223 3444 3691✓ 3706 3836 3854 4021 4106 4269✓ 4270 4372 4523 4562
- **collections and iteration** (45): 394✓ 532 613✓ 817 921✓ 947✓ 1131✓ 1182 1534 1561✓ 1577 1590 1669✓ 1888 1983 1989✓ 2097 2130✓ 2169 2206 2265 2282 2530 2537 2543 2564 2582 2619 2664 2800 2896 2979 3047 3621 3669✓ 3705✓ 3730✓ 3840 3855 4036 4157 4177✓ 4272 4416 4553
- **net, dns, tls, crypto** (28): 450 490 527✓ 571 908✓ 1132 1274 1557 1560 1613✓ 1783 1848 1932✓ 1968 2061✓ 2102 2254 2419 2429 2609 2634 2695✓ 2816 3115 3972 3975 4205 4592
- **json and codecs** (10): 461 1277 1481 1589 2148 2792 2880 2892 3609 4024

### Compiler and CLI

- **CLI verbs, output, JSON, map, show, docs, LSP, profile** (25): 1 4 5 656✓ 857✓ 955✓ 1083✓ 1085 1233✓ 1254 1331✓ 1332✓ 1425✓ 1866✓ 2135 2589✓ 2739 2767✓ 2936 3046 3214 3287 3762 4249 4295
- **other** (63): 2✗ 12✗ 26✓ 137✗ 181 189 211 277 292 305✓ 347 365 383✓ 384✓ 512 601 769✓ 771 858 917 969 996✓ 1049✓ 1215 1236✓ 1259 1261✓ 1295 1384✓ 1483 1751✓ 1964✓ 1973 2022 2025 2116 2219 2240 2248 2327 2443 2498 2599 2647 2651 3107✓ 3164 3290 3542 3684 3702✓ 3731✓ 3743 3839 3895 3934 3953 3965 4053✓ 4054 4077✓ 4170 4376
- **speed and memory of the compiler** (5): 3 2422✓ 2439 2910✓ 2969✓
- **effects, services, layers, failures, tasks** (143): 59✓ 82= 281✓ 282= 304✓ 318 323✓ 334✓ 346✓ 366✓ 377✓ 379✓ 387✓ 395 397✓ 434✓ 469 491 538✓ 539✓ 543✓ 567 569 581 630✓ 634✓ 660✓ 670✓ 717 951✓ 1038✓ 1103✓ 1108✓ 1160✓ 1171✓ 1180 1199✓ 1201✓ 1206 1220 1224✓ 1237✓ 1262✓ 1278 1338✓ 1339✓ 1519✓ 1551✓ 1554✓ 1572 1574✓ 1684 1734 1765 1778 1801✓ 1879 1890 1921 1930✓ 1950✓ 1961 2017 2018= 2023 2127 2149 2218 2253 2310✓ 2340 2344 2345 2406 2425 2442 2474✓ 2478 2532 2533 2534 2535 2541 2542 2551 2557 2573✓ 2585 2598 2607 2616 2632 2642 2658 2735 2746 2794 2799 2819 2852 2905 2921 2928 2931✓ 2932 2940 2975 2990 2992 3033 3042 3044 3068 3087 3092 3108✓ 3113 3160 3171 3314 3438 3464 3510✓ 3529✓ 3583 3676 3708✓ 3750 3776 3911 3931 4003 4020 4031 4032 4313 4408 4423 4475 4495 4537 4540 4593
- **ownership, views, moves, copies** (197): 118 239 240✓ 244 306✓ 317✓ 321 340✓ 357✓ 363✓ 371✓ 380✓ 385✓ 386✓ 388 396 408 415 422 432✓ 433= 443 457✓ 458✓ 459 470 475 518 529 552 606✓ 635✓ 645 649 786✓ 787 788 789✓ 842 859 957 967✓ 971 977 1041 1048 1079 1104 1112 1114= 1123✓ 1124 1125✓ 1126✓ 1139 1176 1184✓ 1187 1200 1218 1225✓ 1273 1337 1342 1427 1428 1435 1446 1499 1538 1541✓ 1543 1548 1549 1553 1587 1603 1610 1611 1627✓ 1700 1850✓ 1863 1912 1946 1947 1948 1955 1957 1958 1982 2002 2024✓ 2039 2041 2046 2058 2062 2157 2172 2192 2199 2200 2231 2234 2238 2241 2255 2264 2287 2296 2349 2358 2367 2390 2392 2417 2424 2432 2447 2449 2467 2475 2476 2477 2499 2584 2588 2597✗ 2615 2618 2631 2646✓ 2650✓ 2653 2712 2719 2745✓ 2791✓ 2830 2831 2832 2835✓ 2872✓ 2886✓ 2923✓ 2930✓ 2977 3002 3003 3019 3020 3041 3067 3077 3134 3135 3170 3176 3179 3275 3424 3446 3493✓ 3565✓ 3566 3567 3568 3624✓ 3700✓ 3701 3749✓ 3783 3784✓ 3790✓ 3833 3837 3857 3878✓ 3912 3969 4010 4025✓ 4034✓ 4067 4087 4181 4196 4221 4407 4411 4412 4466 4489 4508 4534 4637
- **match, patterns, control flow** (93): 124= 182✓ 356✓ 410✓ 441 521✓ 523✓ 536✓ 568 578✓ 607= 650 651 658 703✓ 774 778 940✓ 950 1037✓ 1135✓ 1221✓ 1260✓ 1308✓ 1362✓ 1482 1487 1545✓ 1550✓ 1573✓ 1614= 1753 1821✓ 1924 2090 2117 2119 2252 2378 2391✓ 2409 2438 2465 2470 2491 2525 2536 2549 2590✓ 2626 2668 2711 2763✓ 2798 2849✓ 2952 2962 3006 3039 3053✓ 3069 3253 3310 3317✓ 3331 3443✓ 3625 3655 3719 3764 3819 3984 4018 4041 4051 4066 4088 4159 4179 4182 4183 4185 4191✓ 4194 4200 4382 4410 4459 4469 4510 4513 4607 4641
- **codegen, LLVM, linking, targets** (33): 143✓ 226✓ 266 278✓ 391✓ 411 731✓ 1040✓ 1097✓ 1301✓ 1316✓ 1546✓ 1615✓ 1926 2212 2374 2497 2519✓ 2523 2566 2630✓ 2704 2919✓ 3059✓ 3221 3312 3422 3561 3710 3983 4180 4450 4538
- **FFI, C ABI, exports** (26): 154✓ 269✓ 327✓ 815 847✓ 848✓ 911✓ 970✓ 1027✓ 1042✓ 1115✓ 2256 2257 2472 2522 2623 2654 3045 3109 3180 3220 4065 4149 4184 4422 4633
- **generics, traits, inference, derive** (75): 221✓ 234 399✓ 453 594 598 700 704✓ 706✓ 719 816 834✓ 846✓ 934✓ 968 972 1178 1179✓ 1181 1203✓ 1253 1340✓ 1490✓ 1532 1537 1544 1571✓ 1579 1784✓ 1896 1999 2155 2176 2188 2198 2239 2275 2309 2407 2414 2437 2441 2450 2452 2548 2575 2611 2612 2614 2645 2671✓ 2747 2850✓ 2976 3021 3111✗ 3210 3265 3288 3289 3411 3465 3623✓ 3768 3821 3845 3996 4008 4033 4037 4038 4079 4148 4176 4178
- **lint and prove** (12): 378✓ 390= 583 932 1911 2211 2577✗ 3028 3029 3668 4004 4009
- **literals, constants, comptime, macros** (33): 381✓ 400✓ 442✓ 535 602= 863 978✓ 1207✓ 1602✓ 1672 1740 1951 1954 2000 2232 2418 2444 2446 2448 2453 2574✓ 2667✓ 2768 2786 3110✓ 3699 3703✓ 4019 4039 4052 4195 4240✓ 4533
- **test runner, VM, tape, replay, sanitizers, coverage** (32): 403✓ 467✓ 605✓ 1183 1263✓ 1658✓ 1729 1758✓ 2054 2066 2081 2314 2379 2454 2524 2696 2851 3015 3193✓ 3325✓ 3333 3514✓ 3777 3948 4005 4050 4123 4134 4158 4238✓ 4300 4363
- **packages, manifest, caps, lock, store, cache** (26): 590 614 986✓ 1086✓ 1547 1601 1686 1887✓ 2125 2213 2308✓ 2440 2482 2567 2748✓ 3035 3037 3093 3159 3252 3505✓ 4040 4090 4231 4255 4509
- **parser, formatter, syntax messages** (6): 1166 1578✓ 2045 2545 2613✓ 2818

### Documentation

- **all** (36): 157✓ 412 418✓ 474✓ 680 952 975 1458✓ 1809✓ 1929✓ 1931✓ 1963 2183 2184 2185 2186 2493✓ 2621✓ 2625 2665 2793 2825 3007✓ 3162 3272✓ 3761✓ 3789 4022 4111 4150✓ 4349✓ 4366✓ 4367✓ 4541 4552 4567

### Install, update, release

- **all** (41): 20 133 153 290✓ 409✓ 641 997 1476 1518 1744✓ 1770 1775 1786 1842✓ 1874 2067 2069 2153✓ 2182 2343 2375 2394✓ 2413✓ 2423 2426 2644 3049 3240 3249 3297 3326✓ 3423 3492 3590 3980 4045 4092 4175✓ 4193 4507 4539

### Packages (pkg/)

- **arrow** (2): 1374✓ 2918
- **audio** (2): 337 2068
- **brotli** (1): 489
- **bsqlite** (95): 310✓ 655✓ 804 835✓ 902✓ 973✓ 974 1161✓ 1172✓ 1197✓ 1202✓ 1204 1282✓ 1373✓ 1432✓ 1489✓ 1522✓ 1552✓ 1565 1580✓ 1646 1648 1733✓ 1738✓ 1739 1769✗ 1793✓ 1794 1824✓ 1827 1836 1861✓ 1862✓ 1936✓ 1945✓ 1998✓ 2080 2087✓ 2088 2114✓ 2160 2393 2400 2430 2431 2462 2471 2518 2558 2655 2659 2694 2720 2853✓ 2854✓ 2866✓ 3061✓ 3062 3063 3064 3066 3079 3119 3204 3205 3206 3270 3305 3306 3354 3355 3356 3513 3633 3634 3635 3636 3667 3729 3732 3746 3747 3785 3814 4015 4048✓ 4116 4252 4253 4265 4266 4267 4417 4440 4588
- **cache** (3): 456✓ 2091 2795
- **cli** (19): 1808✓ 2311✓ 2312 2341 2342 2410 2411 2412 2506 2531 2736 2769 3054 3222 3748 3853 4057 4192 4543
- **color** (1): 2520
- **config** (1): 468
- **decimal** (1): 3351
- **diff** (1): 2230
- **git** (4): 1372✓ 2131✗ 3365✓ 3366
- **grammar** (7): 2672 2673 3362 3363 3364✓ 4499 4506
- **graph** (1): 3378✓
- **grpc** (1): 1595
- **http** (58): 126✓ 178 314 315 325= 374 492 494 495 517 573 574 580✓ 588 960 1430 1535 1562✓ 1616 1624 1692✓ 1693✓ 1752✓ 1818 2001 2056 2063 2086 2099 2136 2150✓ 2280 2461✓ 2503 2559 2560 2561 2562 2565✓ 2587 2924 2941 2942 2943 2944 3153 3187 3228 3229 3254 3271 3321 3379 3673 3805 3806 4078✓ 4271
- **image** (7): 2331✓ 2332✓ 2347 2878 3844 3925= 3929
- **jsonrpc** (1): 2900
- **jwt** (1): 1346
- **kmeans** (1): 3792✓
- **log** (3): 471 472✓ 3343
- **lua** (3): 3359 3360 3361
- **lz4** (2): 188✓ 1062✓
- **math** (3): 1670 1671 4373
- **md** (6): 1072✓ 2260 3154 3498✓ 3499✓ 3500
- **otel** (1): 2807
- **parquet** (8): 1275 1369✓ 1375✓ 2100 2321 2333✓ 2334✓ 2648
- **pdf** (3): 542✓ 3870✓ 3871
- **pg** (3): 910✓ 3804 4155
- **proto** (1): 3168
- **quic** (7): 1349✓ 1617 1817 1845 1846 2515 3978
- **regex** (15): 1623 1774 2203 2204 2433 2643✓ 2781 3057 3128 3523✓ 3524 4268 4535 4577 4578
- **sketch** (1): 3377
- **sql** (4): 823 1834 1835✓ 3807
- **sql.pg** (3): 222✓ 2528 4140
- **sql.sqlite** (10): 1732✓ 1785✓ 1934 2563 2656 2657 3106✓ 3384 3872 4261
- **svg** (9): 1661✓ 1662✓ 1663✓ 3371 3372 3373 3374 3375 3376
- **tar** (2): 2330✓ 4246
- **time** (2): 2911✓ 3367✓
- **tls** (21): 177 245 372 435 496 860✓ 1345 1502 1503 1505 1509 1596 1694 1814 1815 1816 1844 2227 3212 3213 4160
- **trie** (1): 3973
- **untagged** (45): 170 209✓ 373 610 798 799 800 989 1593✓ 1594✓ 1625 1657 1731 1759 1819 1843 1847 1856 1857 1915 1966 2221 2490 2500 2581✗ 2600 2649 2709✓ 2721✓ 2789 2810 2811 2820 2926 2997 3051 3052✓ 3328 3976 3977 3982 4128✓ 4467 4468 4470
- **verify** (3): 1478 1889✓ 4429
- **vt** (9): 284✓ 285✓ 286 287✓ 288✓ 2147 2908 4392 4393
- **watch** (3): 1564 2366 4419
- **xml** (1): 3255
- **yaml** (11): 444 446 447 448 449✓ 451 452 2261 3352 3353 4320
- **zip** (2): 2093 3152

### Tools (apps/)

- **bawk** (17): 6✓ 27✓ 28✓ 29✓ 30✓ 31✓ 32✓ 33✓ 34✓ 35✓ 36✓ 37✓ 38✓ 184✓ 2262✓ 3994 4520
- **bcsv** (1): 2686✓
- **bdiff** (1): 2513
- **bdu** (4): 7✓ 9✓ 2057 2060
- **bfd** (7): 10✓ 14✓ 22✓ 995✓ 1022✓ 1023✓ 1068✓
- **bgrep** (22): 11✓ 13✓ 17✓ 18 19 60✓ 200✓ 999✓ 1370 1379✓ 2132✓ 2508 2554 2555 2556 2700 2703 2756 2758 2759 3357 3913
- **bjq** (27): 8✓ 23✓ 1920✓ 2146✓ 2201✓ 2259✓ 2338✓ 2434✓ 2435✓ 2495✓ 2516 2517 2526 2527 2538 2539 2547✓ 3281 3282 3283 3284 3285 3286 3995 3997 3998 4589
- **blood-sd** (1): 2489✓
- **blood-tools** (4): 15✓ 24 25 114
- **bmd** (2): 2708 2760
- **bproto** (10): 1288✓ 1289✓ 1290✓ 1291✓ 1376✓ 1377✓ 1378✓ 1380✓ 4321 4322
- **bsed** (15): 311✓ 312✓ 313✓ 701✓ 1919✓ 2202✓ 2205✓ 2263✓ 2463✓ 3236 3344✓ 4316 4317 4318 4319
- **bterm** (2): 2606 4438
- **btoml** (4): 21✓ 225✓ 702✓ 2707✓
- **untagged** (32): 308✓ 426✓ 427 591✗ 1039✓ 1222 1445 1461 1463 1479 1540 1787✓ 1916 2042 2195 2233 2318 2428 2546✓ 2594 2595 2629 2635✗ 2802 2821 2828 4162 4248 4347 4348 4551 4566
