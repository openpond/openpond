# Desktop workspace checks, December 7

## Project links stay on the device

A project can reference several models, benchmarks, datasets, graders and folders. Two projects can reference the same item. Removing one link leaves the original item and the other project intact. The local store scopes links to the profile, account and workspace. Hosted references still require access to the underlying resource. Existing cloud project browsing, explicit uploads and local checkout associations remain separate.

On an existing signed-in profile, three local projects were available. The picker offered 106 device-local model links, including 73 hosted references. No team link action or remote project membership request appeared. A local persistence check reopened the store, removed one of two links to the same item and verified the other survived. The selected workspace had no cloud project for a Source tab check.

## Loading

Open a tool from a fresh window, wait for useful content, close it and reopen it. Repeat after changing project and account. Time the controls and actual records separately. Check hidden requests, denied access and scroll beyond the first batch. Keep active sessions and drafts intact.

The renderer reuses scoped queries. Desktop can persist bounded catalog summaries and refresh eligible snapshots in the background after checking access. Selected evidence, live revisions and permissions still require current reads. Closing a tool pauses optional work. Startup overlaps bootstrap with module loading and defers speculative history reads.

These Linux development observations used two existing profiles. CPU load, disk activity, development reloads and hosted availability varied. The samples came from several revisions during the work. They are diagnostic observations, not release thresholds.

| Surface | Observation |
| --- | --- |
| Conversations and Chat | Larger profile reached the rail in 4.75 seconds, then 2.75 seconds on reload. Earlier visits took about 10 seconds. A separate development cold load took 21.57 seconds. |
| Projects, Files, Changes and Editor | Opened a local file in 1.78 seconds. Changes took 2.07 seconds after a switch. The earlier project membership read took about six seconds before removing team synchronization. |
| Chat beside, Details, Agents, Browser and Terminal | Opened the cards and revisited them. Browser navigation, terminal execution and agent submissions were outside this check. |
| Models, Benchmarks, Datasets, Graders, Overview and Serving | On one profile cached rows reappeared in 19–22 ms. Reload took about 4–9 seconds. Some larger-profile cold reads exceeded the observation window. Scrolling exposed additional rows in both Datasets and Graders. |
| Results | Larger profile showed 76 rows in 6.93 seconds. Reopening the Training filter showed 30 rows in 480 ms. |
| Logs | Closing with previews underway stopped new preview and catalog requests for the next 16 seconds. A separate cold visit had no retained entries by 12 seconds. |
| Generated files | Final indexed query returned a confirmed empty list in 601 ms. The card settled in 1.49 seconds and reopened in 360 ms. Verify populated previews separately. |
| Automations and Inbox | Automations shared initial reads and stopped polling while closed. Inbox showed access denial and Retry. Populated assignments need an authorized profile. |
| Activity, Harness, Providers and Connected Apps | Opened and revisited each. Activity showed 100 cached records. Harness requested the selected history. |
| Team chat, Communities and Walkthroughs | Opened and revisited without sending messages. |

In light and dark appearances, inspected Main menu, Layout, New, account, Project and the Open project dialog. Each showed a single neutral one-pixel edge. Docked cards kept their existing treatment.

Before release, repeat on the packaged app, verify slow hosted reads under normal load and confirm access changes clear protected rows during background refresh.

## Chat preset and navigation

In the signed-in Linux web preview, checked the default at 1440 × 950 and 980 × 680. Chat filled the height beside Conversations and Automations. Switching from Research to Chat restored that split. Reload upgraded the unmodified previous default and retained a named layout, a custom placement and an intentional Chat unpin. Checked light and dark appearance. At the default left width the scope caption previously clipped Automations. The compact header now shows its full title and keeps scope in the placement tooltip.

On the larger profile, selected a local project, opened Files and Changes, opened a Markdown document in Editor and returned Home. This checks navigation and reads. Writable saves and dirty recovery still need separate coverage.

The default Automations card exposed a startup error on a modified local Profile. Its optional discovery request now returns a successful null catalog when the selected local revision is dirty or uncommitted. Confirmed HTTP 200 and no workflow error on reload. Other schedules remain available. Explicit workflow discovery still requires a valid revision.

## Cold hosted reads

For Project membership, Desktop now uses the existing mixed-kind resource listing with its cursor. The previous Desktop path made four parallel collection requests. With an existing production profile, a shared Project returned the same visible resources in 117 ms across four reads and in 68 ms across one read. A personal Project returned the same set in 113 ms and 72 ms respectively. A follow-up through the changed SDK used one row per page and reproduced the same identities, revisions and owners for both Projects. Separate attempts returned HTTP 429 and 503 while other dev checks were running. These samples measure the upstream listing only. The private Model source retains its separate Model-only authorization check.

In the existing test profile, first Results rows appeared 4.52 seconds after the card attached versus 10.86 seconds in the earlier sample. Project membership completed in 4.61 seconds versus 10.49 seconds. Results mounted 25 rows initially and reached all 190 retained evaluations on scroll. Project and linked hosted execution pages request 15 rows each, and the broader Projects request stayed idle. These samples include hosted response variability and the membership changes above.

In a follow-up, Results dispatched its independent reads while project membership was still pending. First rows appeared about 3.4 seconds after the card mounted, then 2.0 seconds on reload. The linked 15-row execution request returned a continuation cursor. With the general membership response held, Serving resolved its project view in about 1.4 seconds after opening. All deployments showed 24 rows, and the warm toggle returned in about 110 ms without a new catalog or status read. A fixture with one visible deployment, then HTTP 403 on membership, verified that cached deployment rows disappeared. Retry returned to the test project.

In a warm Logs session, switching to Evaluations took 62 ms and switching to All took 38 ms, with zero API requests after the initial catalog. Refresh completed the three scoped catalog requests in about 332 ms. Running Agents deferred the Scheduled module. Its first opening issued one worklist request, and reopening took 118 ms with zero requests. Usage requested the summary on entry and waited to fetch records until the Requests table approached the viewport. Recorded Activity reopened in 122 ms with zero requests.

In the same profile, Inbox completed its assignment read without requesting the project catalog or training state. Opening the Project filter fetched the catalog once. The prior path fetched the catalog on entry.

Timing probes on the smaller existing profile separated local access checks (5–33 ms), disk reads (5–61 ms) and writes (3–8 ms) from remote work. One Models request waited 2.60 s for membership before an 8.29 s collection read. One Datasets trace spent 7.71 s resolving the account, then 1.91 s on membership and roughly 4 s fetching collections. Concurrent waiters can share one account lookup. Do not sum their durations.

With independent cold reads overlapping membership, a concurrent fresh probe returned 73 models, 15 benchmarks, 30 authored datasets, 30 releases and 30 graders. Membership took 2.69 s, collection reads took 7.15–11.71 s and observed requests finished in 7.85–12.39 s. The membership wait overlapped the data reads. Different upstream times prevent inferring a fixed speedup. Protected data still requires current authority before display or persistence. The desktop catalog cache now uses version 2, so older snapshots rebuild on first use. Project revision checks still precede dependent reads. Timing probes were removed.

An isolated service check used disposable SQLite storage and delayed identity, membership, project and mutation responses. After switching profiles, late responses from the old profile left the current profile’s reads and on-disk snapshots intact. A same-profile write invalidated the affected rows and an overlapping read retried once. True access denial still returned 403 and cleared protected snapshots. Live workspace access was unchanged.

The Results renderer used four hosted training pages built from authorized summaries. With active runs in the first and third pages, polling requested those two cursors and preserved all 12 visible rows. The probe then added a fifth page while withholding a refresh response. Releasing an HTTP 403 hid the affected rows. Retry read all five pages and restored the authorized history. An isolated QueryClient check covered moved cursors, cancellation, and a newer authorized head superseding a delayed denial.

After restarting without probes, checked all six cards in a signed-in renderer. Controls appeared in 0.34–0.70 s. These visits had mixed cache states.

| Card | First visible records |
| --- | --- |
| Models | First hosted row in 7.28 s. Verified 23 Hosted badges among 25 rows. |
| Benchmarks | 15 rows in 7.45 s |
| Datasets | 25 rows in 6.69 s. The separate live pin lookup followed the table. |
| Graders | 25 rows in 1.65 s |
| Serving | 25 rows in 0.71 s |
| Overview | First names in 0.89 s, eventually 18 table rows |

## Logs

The existing test dev profile had no direct native run rows and 37 verified linked training jobs. Logs All rendered four scoped sources from the authorized linked page. Opening an exact Training source showed all 11 retained entries. App opened as an installation-only view, then Pinned restored search in 54 ms with no new requests. A second exact source preserved the pin and Resume following restored scoped All. The existing local runtime event and cursor stream checks passed. The test project had no project-attributed live Agent children, and Serving provided status snapshots only.

On the same profile, closing Results cleared its address and Logs returned to the Project catalog. Reopening Results and Logs from separate rail buttons restored the selected training job without a run URL. All followed the same exact job and loaded its 11 retained entries. This passed from both Results History and the legacy full-detail Training route. Pinning kept the job through hiding Results, and Resume following returned to the catalog. The pass used read-only browser requests.

A later installed pass at `2a3ee88d7` started with Results already open in the saved Research layout and no Results address. Rail reopening switched to a collection address and lost the inspection. The updated shell remembers the route of a Results card opened by a layout. With the existing test profile on `pnpm dev`, reopening through the actual rail kept the address at `/`, restored the same training inspection and let separately open Logs All follow the exact job again. All 11 retained entries loaded. Both Results History and the explicit Full detail route survived reopening. A first rail open with no prior Results card still opened the collection address.

The exact `19fd4ab09` Linux candidate repeated the saved-layout sequence with the existing test profile. Results started in the saved layout at `/`. After both tools closed, the Results rail restored the same inspection at `/`. Logs reopened as a tab. Separate card made both tools visible and Logs All followed the same training job with all 11 entries.

On installed Linux `cd20302c4`, two different retained training runs showed all 11 entries each. Opening a run already inspected selected its existing tab. Keyboard arrows switched between the run tabs, and closing one left History and the other run. Closing and reopening Logs restored the pinned first run and its search. An explicit read of the second run kept the first pin available. Resume following returned All to the second run. App diagnostics kept installation scope. With the same signed-in profile in Home, a retained hosted evaluation reopened with its exact Results and Logs identities. Logs loaded 100 of 101 retained events before and after. The legacy training inspector retained the exact run and its Diagnostics tab through reload and browser Forward. Return to the filtered Results collection, the exact evaluation URL and warm latency still need verification.

### Terminal and Python

The existing dev profile opened an explicit Python interpreter, reviewed a multiline selection and used the independent Variables tool. A dock move and a nine-second hide kept the same PID and globals while the selection completed. After a forced websocket reconnect, the same session returned with a stale variable snapshot that refreshed on demand. Ctrl+C restored the ready prompt. Confirmed Restart created a new PID and cleared globals. Explicit Close ended the session.

A disposable real PTY also verified shell state across reconnect, unrelated scope denial, safe variable summaries without custom representation or string contents, and exact traceback attribution at line 17. Eleven existing terminal scope tests passed. A later existing-profile Chromium check opened a real local Python traceback in a 26-column Terminal. Clicking its fourth wrapped row read the exact Unicode filename through the local file route and positioned Monaco at line 9. The temporary file and shell were removed. Installed runtime acceptance remains open.

Measure from opening Logs to a selectable source and to an actual retained event separately. An empty preview proves neither absence of other runs nor a failed fetch.

| Existing profile | Earlier behavior | Revised behavior |
| --- | --- | --- |
| Smaller | Frame at 175 ms. Empty hosted evaluation previews occupied all three slots. Training started at 11.47 s. First event at 18.37 s. | In a successful pass, verified sources at 2.86 s and first event at 14.52 s. Two automatic previews instead of eight eventual reads. Another pass hit a hosted 503. |
| Larger | First local event at 10.11 s. | One cold pass showed sources at 7.47 s and 100 events at 14.62 s. Another took 9.69 s for sources. No consistent cold improvement established here. |

In a later smaller-profile pass without concurrent builds, the shell appeared at 231 ms, verified sources at 4.16 s and events at 9.25 s. Reopening took 156 ms, 1.50 s and 3.56 s respectively, including reauthorization. Switching from All to Training removed evaluation rows. Opening one training run showed ten entries in 2.46 s with one desktop logs request.

In the final larger-profile pass without concurrent builds, the shell appeared at 209 ms, verified sources at 2.42 s and 100 events at 7.37 s. Reopening took 283 ms, 1.19 s and 2.20 s respectively. No cached rows appeared before verification. Twelve sources produced three automatic preview reads. Earlier slower samples above are retained to show variability.

On the larger profile, loading older runs added four choices without fetching their diagnostics. Selecting a run opened its view in 384 ms and showed 100 events another 975 ms later. An unmatched search hid entries and disabled Copy. Closing the card with refresh enabled started no further catalog or preview reads for 16 seconds. Aggregate search covers loaded previews. Use the explicit control to include all displayed runs.

Local evidence still depends on account and workspace verification. Personal workspace resolution can require remote organization reads before and after local access. Measure those separately on a slow profile before changing authorization behavior. Consider returning one bounded preview with the authorized list if the second round trip dominates.

## Earlier loading validation

Existing tests passed for catalog sharing and model hosting (8), plus workspace refresh, workspace diff, local harness workspaces and local experiment lifecycle (38). The repository structure, reachability, theme and dependency checks passed. The web and server TypeScript projects passed with standard tsc. The production web build passed with bundler warnings. No tsgo ran. Focused lint and whitespace checks passed. The separate repository-wide lint command reported 216 errors across 126 files, including earlier dock layout validation. The full CI suite and packaged desktop acceptance were outside this pass.

## Phase 6 cleanup and creation dialogs

### Automated Desktop checks

Routine pull requests and releases no longer run the dev renderer proof or keyboard navigation through named tools and creation menus. The Desktop pull-request job runs for packaging inputs and checks the built package. Release jobs still verify packaged startup, the renderer bridge, Content Security Policy and token isolation. UI checks below record manual observations from an existing profile.

### Connections

On the existing signed-in dev profile, opened Connections from the rail with the keyboard. The dialog centered over the existing dock. Arrow keys switched tabs and Apps requests began when Apps opened. Escape dismissed nested dialogs first, then Connections, with focus returned to the launcher. Backdrop dismissal preserved the workspace. Reload and named arrangement tests removed legacy Connections cards and kept the last tab choice. Plan usage opened Providers. Settings → Providers and Apps & learning preserved the Settings surface. Direct `/apps` and a 750 × 620 viewport passed. A signed-out bootstrap fixture kept local Provider controls and showed the sign-in requirement for hosted operations.

### Shared Results and Logs catalog pages

Results and Logs use the same first-page inputs for hosted training and evaluations under the exact same account, Project and filters. Matching training reads in the existing test profile returned the same authorized snapshot with 15 rows in 181 and 183 ms. A warm Logs reopen showed the 15 sources in 458 ms. Loading older runs sent its own opaque cursor and limit of four, returned four additional sources in 4.82 s and increased the list to 19. Explicit Refresh requested a fresh page. No active jobs or hosted writes were involved. Independent older pages remain separate, and active training can reorder its cursor, so polling still refreshes the loaded sequence.

### Exact hosted Logs and background tool reads

On the existing test profile after restarting the development server, Open logs displayed 11 retained entries in 5.14–6.05 s across two cold renderer visits. The exact authorized responses took 4.69–5.72 s and carried Project and manifest pins. Reopening the same source displayed the 11 entries in 137 ms without a new request.

The test project’s Inbox returned an authorized empty list with 757 ms server TTFB. A renderer fixture checked populated, denied and confirmed-empty Inbox states. Activity returned 10 all-time records in the existing profile. The summary and recent request responses took 10 ms and 3 ms server TTFB, respectively. The recent request read waited for the viewport. With a slow summary held by the browser fixture, requests settled independently. Changing the selected range canceled the old read. Retrying a requests-only denial kept the summary available. No hosted state changed.

In the test project’s renderer, an intercepted Scheduled Run now action appeared in 315 ms. The parked tab made no schedule list or run-history requests for 5.8 s, retained the selected row, and resumed after simulated connection recovery. A permission denial cleared the row and stopped polling until manual retry. A separate browser fixture preserved exact dirty draft text through same-Project navigation, restarted an interrupted auxiliary read, reused the settled result on a later reopen and required confirmation only for explicit discard decisions. A confirmed Project switch opened a blank draft. Mutations and preference writes in these fixtures were intercepted.

### Serving and catalog scope

On the existing test development profile, This project fetched deployment links independently. All deployments showed 24 visible model rows, and model catalog and serving status completed separately. One trace took 361 ms for the Project’s links, 135 ms for the final workspace model response, and 3.77 s for a serving-status response. Other initial requests were canceled during view establishment. Switching back to This project and reopening All deployments issued no further catalog or status requests during the 1.5-second observation. These are renderer samples. Eight existing server tests passed for the bounded persisted catalog and model-hosting paths.

### Settings loading and paging

In the existing development profile, Dataset Storage showed two roots and one registered Dataset. Conversation Imports showed seven connectors. Warm reopens made zero Storage or Imports requests. Their explicit refresh actions issued both Storage reads and one Imports inventory read. Account Remote Access displayed the active account and default workspace. Direct Tailscale made zero status requests while collapsed and one when expanded. A native Electron pass opened all three Settings sections and returned to the same Research layout with the selected model and Results tab in place.

The installed staging profile later timed out at six seconds on three Conversation Imports pickers during a bounded sequence. The server kept closed picker requests in the same work queue, so the sample could not attribute each delay to its provider. The picker now walks native file trees once per scan and skips OpenCode's storage revision calculation. In a disposable 312-row comparison, Codex went from 108 to 77 ms, Claude Code from 152 to 80 ms and indexed OpenCode from 5 to 1 ms. The probe compared all first and later page rows, counts, selection keys, search, date filters and an invalid selection. OpenCode's normal collector still reported the full revision and detected a change to a stored message part. All 13 existing native history and collector job tests passed.

Read-only checks on retained staging sources found 38 identical Claude Code rows. The single-page comparison took 237 ms and 101 ms, so it cannot measure the improvement from removing repeated directory walks. OpenCode's two SQLite query variants produced 3,736 identical projected rows in 118 ms and 43 ms. Those times measure the SQL only. The real Codex scan exceeded the 8.5-second limit both before and after the change.

A disposable authenticated loopback HTTP check closed an active file picker after 70 of 4,700 files had opened. The next provider read went through the queue and returned identical rows in 114 ms after closure. A disconnected queued picker opened no SQLite pages. A SQLite refresh stopped after two of 35 pages. Refresh cleared the prior cache entry, so the next request read all 35 pages and returned the same rows and selection. Completed metadata remained reusable for warm reopen. A queued Stop still applied after its requester disconnected, and requests without the local authorization token returned 401.

The retained staging Codex source contained 1,370 candidates and 1,262 were compressed. A 300-file sample spent about 2.58 s reading archives, 2.07 s inflating them, 1.32 s validating UTF-8 and 1.53 s splitting and parsing lines. The metadata reader now stops line parsing after the required 12 nonempty records and still validates the full archive. Among 120 retained files, both implementations produced the same 114 readable rows and selection keys. Six files failed before parsing in both versions. On the same decoded texts, split and parse time fell from 1,406 ms to 62 ms. That measurement covers the parser.

The recent-page path returned the first 50 rows from the existing staging Codex source in 265 ms, the next 50 in 266 ms, and the third page in 584 ms. Complete scans took 23–34 seconds. In a comparison around an active write, all 50 original keys were retained and three modification times changed. A fresh page then matched the complete inventory's first 50 rows and order. A disposable corpus also verified continuation through the exact final count, same-time records, duplicate native IDs, malformed archives, and revalidation of selected keys. Fresh validation of one displayed key took 28 ms on the retained source. The timings are source-level reads.

The installed Linux picker loaded the first 50 rows in 14.91 s. It rendered the next 50 in 231 ms and kept the selection. Refresh kept the first-page keys and the selection, and exact-ID search returned the expected single row. A request-ID-matched repeat spent 12.04 s in Chromium before sending and 198 ms in the server. One separate run with an injected high-priority Fetch hint spent 2.67 s before sending and 169 ms in the server. The first run had 15 observed concurrent loopback requests and the second had 13. These runs locate the delay before send. The second run cannot isolate the effect of the priority hint.

The installed exact-ID search separately held an inventory request for 33.07 s. A disposable authenticated HTTP check on the separated queues kept Inventory, Status and Stop usable during a held conversation scan. Earlier writes were visible before the scan, and a canceled queued read skipped its collector lookup. Mid-scan source and approval changes returned 403 without rows. Ordinary sync progress left the page valid.

The high-priority trace included four completed evaluation-workspace calls and a native setup probe. The history tools now release their background provider checks and stop project discovery and learning polling while the picker is open. They retain current choices and resume discovery when the picker closes. The picker continues to read collector inventory for connection status.

Installed Linux `d1ffd7dbb` switched the existing staging profile from Home to a Project, reloaded the renderer, and returned Home. After reload, the Project showed the same two Dataset rows in 4.367 s and two Grader rows in 2.226 s. Scoped Benchmarks and Results confirmed empty in 2.056 s and 5.499 s. Returning Home restored the baseline windows of 25 Datasets, 25 Graders, 30 Benchmarks and 25 Results in 560, 201, 632 and 1,281 ms respectively. No rows exclusive to the previous scope appeared in the observed snapshots. Two Graders belonged to both scopes. The profile's original layout and focus were restored.

Immediate Home reopen reused the ordered Datasets window in 117 ms with no catalog request. In a separate cold retry the Datasets controls appeared in 6.489 s. The matching period included initial Datasets assets that took 2.390–3.039 s and a startup evaluation-workspace request that occupied 7.227 s. The longest measured main-thread task took 455 ms. The sample leaves the source of the browser resource wait open.

Concurrent learning catalog reads for a named hosted Project now share its in-flight authority read. Each caller still checks the complete Project revision and its own catalog scope. In a disposable service probe, concurrent first-page evaluation and training reads used one Project GET where the previous code used two. Each awaited membership, and distinct owners and Project IDs stayed separate. After settling, the next request checked the Project again. Invalidation and account change discarded stale results, while denied and archived Projects returned no catalog rows.

An installed `ef1b6158` staging trace followed a Project with zero runs. Membership finished 1.689 s after opening Results. Workspace identity ran from 1.697 to 3.191 s. The direct hosted catalog first pages finished at 4.214 s. Six managed method lists returned zero rows in pairs. The last Weight Space list finished at 7.634 s, 72 ms before Results showed the empty state. The prior 13.562 s run lacked measurements for the managed lists.

With the first patched renderer, workspace identity finished at 513 ms while membership was still pending. Managed reads started 5 ms after membership finished, and the empty state appeared at 7.911 s. With both changes, the installed native binary served the refreshed renderer. The three direct reads finished by 4.223 s. Three managed reads then overlapped on the wire for 314 ms after membership settled. Every source returned zero rows for the selected Project, and the UI reached empty at 11.886 s. Two managed requests spent about 4.6 s from send to headers. The profiles used the same Project picker rule. Exact Project equality across runs and a repeatable end-to-end speedup remain unverified.

A controlled test using the actual history limiter ran six 80 ms reads in 245 ms with two slots and 161 ms with three. The shared pool also kept its absolute limit at three with mixed requests, and aborted queued reads did not start. Only eligible Project Results first pages can use the spare slot. Direct sources, polling, pagination and existing authorization keep their previous rules.

One live profile refresh sample used two scoped endpoints in parallel. The longer request took 145 ms, and both transferred 5.7 KB. The full bootstrap sampled in the same profile took 760 ms and transferred 405 KB. These were individual requests from the development server.

Five existing conversation sources returned their first page without a cursor. Two sources exceeded the 22-second read-only sample window. The development installation offered one active OpenPond Profile, so a browser-only fixture used the same connection and a separate profile key to exercise pagination. A delayed old page was canceled and its selection cleared, current paging completed, and a simulated 403 removed protected rows and selection. No conversation was uploaded and no access setting changed.

Configuration and Harness were also exercised on the existing development profile. A collapsed Configuration visit made zero requests across 6.8 s with an already fresh status. The previous build made three across a comparable visit. The file editor kept the faster poll, preserved a draft when an external revision changed, disabled Save and reloaded the current file explicitly. A simulated issue appeared on the real 30-second health poll while Appearance was open. Harness activity appeared after 341 ms while a separate Refiner response was delayed four seconds. Switching tabs canceled the held request. Refiner denial hid its profile, kept authorized Harness activity visible and recovered on Retry. Four warm tab switches made no history requests. The denial and revision change were simulated in the browser.

### Projects

In native Desktop development with the existing test profile, Manage Projects opened the hosted and local directory in a centered dialog. Opening the test project row showed its linked resources inside the same dialog. Escape returned focus to the project picker and preserved the selected project, open Model overview and inspection tab in Results.

A separate read-only browser pass exercised direct directory and exact test project detail links, Recorded activity, opening its sources, New chat navigation, an unavailable project, and Back and dismissal. At 480 px, local details and nested Add folder stayed navigable, and Browse opened Files. Old current, named and previous layouts discarded their Projects card. Selecting, reselecting and reloading the test project left the dialog closed.

A fresh browser context on the existing signed-in profile repeated Manage Projects and test project selection. Manage Projects opened a dialog with no Projects tab in the dock. Escape returned focus to the picker, and selecting the test project left the dialog closed. The starter Chat layout and explicitly applying Chat opened Agents on Scheduled. Switching to Running survived reload.

On the exact `19fd4ab09` Linux candidate, Manage Projects opened one centered dialog, left the address intact and closed on Escape. The layout parser also removed the retired Projects panel, rail placement and references from the current, named and previous layouts while preserving neighboring Chat. Project reselect is covered by the earlier installed and development passes.

On the exact `cd20302c4` Linux package, the title-bar picker, File menu, `/projects` and a legacy detail link each opened one centered modal outside the dock. The same dock tabs stayed open, and Projects was absent from the rails and Tools. Escape restored focus to the picker. The old detail link used a disposable missing ID and showed its unavailable state in the dialog.

### Retained evaluations

Opened the retained evaluation manager in native Desktop dev on the existing test profile. An archived page in the attached folder showed five verified tasks before attachment. Closed the review without changing the index. A separate service run on the same profile attached one disposable local page, rejected a stale review after changing the fixture, read the exact page, verified idempotent retry and removed the fixture entry. The original 190 entries matched by identity after removal, and the fixture file stayed intact until test cleanup. The installed-client revocation and detached-folder checks remain in final acceptance.

The archived files keep their original workspace identity. In the test project, 127 pages came from another original workspace. The local attachment controls access to these files, and the original workspace stays part of the comparison identity. Opening a local page does not authorize access to its original hosted run.

The test project’s backend returned 190 entries and the four-task page that previously failed the archive read. Replaying those authorized responses in Chromium verified ArrowDown task selection, Output, Input, Grader and Trace, Escape returning focus, and keyboard resizing from 50% to 54% in a maximized card. A separate live browser opened a linked training run and displayed its recorded rollout and optimizer summary. The existing evaluation comparison suite passed all six tests. Native cross-source comparison and typed chat review still need browser acceptance. Some source projections omit numbered attempts and private verifier answers.

The hosted evaluation Play review displayed the exact run, dataset hash and budget. A selected-task Rerun displayed the admitted receipt, task and seed. Escape restored focus and retained the selected run. With active state simulated for that verified run, Stop reviewed the exact target. Dismissing each review produced zero mutation requests.

Hosted training Stop verified the real reviewed job, Model Project and submission fingerprint. A simulated newer job version disabled Confirm. An isolated HTTP proof rejected a mismatched actor, submission and version without sending a mutation. After restarting the existing-profile Desktop dev launcher, the actual local route returned 405 for GET and 403 for a fabricated actor before any hosted control request. Main hosted training Play and Rerun still need a complete owner recipe. Candidate re-admission and full-population native harness single-case reruns remain unavailable.

### Training and Benchmark comparisons

The existing test development profile opened training-to-training and training-to-Benchmark comparisons on real records. Missing post-training evidence produced an explanation and no score deltas. An isolated source fixture accepted the verified native job, registry candidate and linked Benchmark dispatch. It checked Home through the exact Project-scoped submission and rejected substituted artifacts, unrelated executions, stale submissions, Project mismatches and denied membership. Existing evaluation comparison suites passed nine tests, including a verified numeric delta and rejection for changed scoring or Dataset identity. A positive training comparison remains unverified in the installed renderer.

### Results handoff to Chat and Logs

The existing test profile opened a retained task and offered Copy reference. It withheld Add to chat for a conversation outside the task’s Project. A development renderer fixture exercised the review with a matching chat, verified that input, output and grader verdicts start unchecked, and compared the approved draft text and destination with the review. Cancel sent no draft event and reopening cleared the switches. No chat message or hosted mutation was sent. A local source probe distinguished two receipts for the same task, omitted the receipt field from legacy responses and excluded private event payloads. Live evidence for case-scoped Logs remains pending a suitable Benchmark.

### Modification evidence in Results

The existing signed-in Desktop profile opened Results at Home. An isolated browser response used the existing verified activation fixture to supply one local observation from a temporary service store. Its catalog row made zero detail requests until selected. Results then displayed the retained capture and its ungraded provenance without execution controls. Changing one captured value in the served response caused verification to reject it, kept the capture hidden and left Retry available. The temporary store was removed. The six actual hosted modification collections returned HTTP 200 with zero rows here, so installed checks still need a populated hosted execution.

### Legacy Results navigation

In the existing test profile, an old Console case link opened the exact hosted Benchmark execution and selected case in Results. The card’s Back action kept the Project and current search in History. Browser Back restored the same case. Read-only route and saved-layout checks covered Console evaluation and comparison links, model-scoped series and entries, and saved scoring pass and case identities. Live scoring-pass and recorded-evidence destinations still need a suitable retained fixture. No hosted record changed.

### Editor

The test profile listed 21 local verifier rows. Selecting a verifier opened its exact read-only Monaco document and retained its revision on Back. Typing and Save left the verifier unchanged. In the existing OpenPond checkout, a disposable Python file verified that split views shared a model and kept independent cursors. Moving Editor through the placement menu kept the same model URI and keyboard undo and redo. One save request wrote the expected bytes, verified by reading the file. The conflict screenshot showed both views retaining the rejected dirty buffer. The browser proof stopped before reading back the external write because its toast selector expected the message without the Save failed prefix. The fixture was removed.

The follow-up save proof passed with an external write after renderer preflight. The server returned HTTP 409, preserved the external bytes and kept the dirty Monaco buffer. Simultaneous saves using the same starting version through the checkout and standalone aliases produced one 200 and one 409. The winning bytes matched disk. Changes opened the file and Back returned to the review. A separate renderer fixture verified line and column selection for Codex citations, Markdown anchors and a traceback frame.

The existing test profile opened a saved Dataset’s Grader in read-only Monaco at the exact module, then returned to the Dataset’s Graders tab with Editor Back. A direct pinned Grader link stayed passive. Explicit Open source reached the same module and returned to the pinned Grader. Browser fixtures covered a verifier absent from the current catalog and a non-code grader that stayed in Definition. No profile data changed. Ten existing server, catalog and route tests passed.

### Authored Dataset sources

Using the existing profile and registered OpenPond checkout, the development membership service discovered a disposable authored Taskset and read its tasks in place. Editing the task document changed the returned content hash and prompt while keeping its source, draft ID and authored revision. Moving the folder made the old source unavailable. The fixture was removed. Installed refresh, offline-folder behavior and existing imported snapshots remain in acceptance.

In the existing test dev profile, the Datasets toolbar opened authored sources, found a disposable Taskset in the attached project folder and showed its task input. Two Back actions returned through the authored list to the main Datasets card. Both source requests returned HTTP 200. The disposable folder was removed.

Connections Apps and the composer now share their status request under the authenticated account and selected workspace. The existing test dev server returned HTTP 200 with the requested workspace and seven status rows. The selected workspace is sent to the endpoint explicitly.

Used two existing signed-in development profiles in fresh browser contexts. Both opened Chat with Conversations above Automations. Changes to test layouts stayed in browser storage. No hosted creation was submitted.

### New actions

- Open Model, Benchmark, Dataset, Grader and Automation from the workspace. At 1540 × 930 in dark appearance and 960 × 640 in light appearance, all five centered on the window without horizontal overflow. Escape returned focus.
- Repeat the four resource forms at 390 × 780. Name received focus, Tab stayed in the dialog and dismissal by Escape, Cancel, close or backdrop preserved the route. Canceling produced no draft writes. Continue to Chat and successful hosted saves still need write coverage.
- At 620 × 620 the automation form scrolled to Enable and Cancel. An open picker consumed Escape first. Checked dirty dismissal separately.
- Also exercised project creation, adding a folder, app connection, Fix-it, personalization, skill pack setup, grader creation, training run setup and New experiment from a published dataset. Selecting a task opened one centered experiment dialog and closing it returned to the dataset. The live project membership request returned HTTP 503 and left Link resources disabled. Retry with live membership. Organization reads also intermittently returned HTTP 500.

### Navigation and layout

- Open Editor beside Chat and close it. Conversations retained its 320 px width. Previously it expanded to 723 px. After dragging to 403 px it measured 402 px after close and reload. Closing Conversations explicitly survived reload.
- Save a temporary arrangement, reload, rename, update, cancel deletion and then delete that arrangement. Save and edit opened centered over the workspace.
- Exercise Benchmarks from the rail and by direct navigation, reload the experiments route, visit Results History and return to Chat. Checked direct Projects, Apps, Automations and account settings routes. In the larger profile, Files displayed 25 tree items. Opening the project README reached Editor and allowed return to Home.

### Linux package smoke

The GitHub build for the comparison checkpoint passed x64 Linux packaged startup, bridge token isolation, the event stream, terminal command output, native Browser input and close, and application shutdown. This automated run used its smoke setup.

The x64 Linux package assembled from `ab3c83150` used the existing signed-in profile. Projects and Connections opened as centered dialogs. Project selection left the dialog closed, Escape restored focus, and both Connections sections worked by keyboard. Project Logs listed 15 training sources and opened 11 exact retained entries. App diagnostics were reachable independently.

The same package retained separate Home and project-scoped hosted Dataset snapshots across two bundled backend processes. The first reads after restart returned their prior row identities in 183–193 ms, with background refresh. The Home training snapshot retained 15 rows and returned in 176 ms with background refresh. The direct project-scoped hosted Dataset snapshot was empty. Local Dataset files and linked training executions use their own readers. These are samples from one existing account.

The installed `cd20302c4` package opened two disposable local projects with the same filename and kept their file contents separate. Ctrl+S saved the intended file, and a stale save preserved both the external file and the unsaved editor draft. Intercepting the renderer confirmation covered cancel and discard for dirty close. The native confirmation was outside this offscreen run. Both projects could read a shared secondary folder. Unlinking it from one left the other link and its file intact through restart. Attempts to remove the primary root were rejected. Home and one project each recovered their own unsent draft after restart. The second project remained empty.

Installed Linux keyboard checks opened Files and Editor through Tools, moved Files to the bottom through Placement and resized Conversations by 12 px. Escape returned focus to the launcher. At 640 × 730, related groups shared tabs. At 1440 × 900 the five groups returned within 1 px and the draft remained. A 200%-equivalent CDP viewport kept the checked shell controls in bounds. Native application zoom remains open.

At 760 × 620 the installed `cd20302c4` Editor was selected but a legacy responsive rule gave its file area zero width and height. The rebuilt `d1ffd7dbb` Linux package kept the exact file visible at 760 × 620, 640 × 730, both sides of the 980 px breakpoint, and after expanding. It also opened Editor → Changes from the selected Project's status bar, displayed the only modified file and kept it visible at 760 × 620. A separate Chromium check covered hidden docked panels and the legacy sidebar's closed and expanded states.

Logs → App exported a diagnostics bundle through the `d1ffd7dbb` package's native bridge. The disposable installation wrote its JSON summary, diagnostic text and two logs. Its health, bootstrap and provider checks returned HTTP 200. A stub received the exact folder path in place of the desktop file manager.

On installed Linux `d1ffd7dbb`, parking and reopening Terminal from the rail kept the same Project shell and output. Ctrl+Backtick reached the renderer but left the card visible. A disposable native session running the patched renderer verified layout reload, focus in the terminal, no key-repeat toggle or PTY input, and a matching shell ID, process ID and working directory after parking and reopening. Output produced while parked appeared on return. Explicitly closing the session ended the shell.

### Source checks and limits

The six existing suites covering sidebar tasks, workspace diff and commands, terminal scope, layout preference writes and refresh coordination passed 46 tests. Removed the obsolete test for grouping workflows that the sidebar no longer renders. Repository structure, reachability, theme, dependencies, changed-file lint and whitespace checks passed. Repository-wide lint still reported 209 findings across 122 unchanged files.

Standard TypeScript checks passed for web and server. No tsgo ran. The web build passed with browser externalization and chunk size warnings. Gzipped entry, MainPane and LabsRoute chunks changed from 66.55, 41.89 and 42.38 kB to 66.49, 43.18 and 49.59 kB respectively. Moving route ownership changed chunk contents. These measurements do not establish a total loading improvement.

Source CI and the Linux package smoke passed at `ab3c83150`. Interactive macOS acceptance, the remaining installed workflow cases and real access revocation are still open.
