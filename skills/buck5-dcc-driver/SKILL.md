---
name: buck5-dcc-driver
description: Design, implement or review BUCK5 DCC bridge drivers for Publisher, OpenDialog, SaveDialog and LoaderDialog, including Adobe host adapters, Aquarium registration and recovery after partial publishes.
---

# BUCK5 DCC driver contracts

Trace both sides of the operation. In `pipeline-buck5`, compare `buck5-apps/buck5_apps/{publisher,workfiles}/mixins.py` with the Maya and Nuke implementations. In `buck5/packages`, check the matching Tool's types **and** its calling component, the Tool SDK, Desktop ToolsHost, bridge and generated client. Pin the deployed contract separately from the checkout. Do not infer server availability from a type declaration.

## Session and messages

- Desktop owns authentication and Tool windows. Bind the launch project, software and endpoints to the session. Join `_tools_host` for launch, register handlers before traffic, then use a unique room per Tool invocation. Send `launch_tool` with `app_name`, `app_id` and `args`. Close only owned sessions. Keep one dispatcher per socket and answer `check_features` from its actual handler set.
- Check room, peer, payload and live project identity. Preserve false in the expected envelope. Serialize same-name requests where there is no correlation ID. On timeout retire ambiguous requests and reconcile mutations before retrying. Dispose listeners and pending work on close. Never broadcast a shutdown to the shared launcher.
- OpenDialog uses `context`, `settings`, `is_file_saved`, `save_file`, `open_file` and `launch_app`. New opens SaveDialog. SaveDialog accepts `save_file` and `create_file` and returns a status. Check each caller's expectations before changing failure handling. Validate template, extension, folder grant, overwrite permission and actual result.
- LoaderDialog advertises `entity_types` and `supported_publish_types` with action codes and labels. Validate `load_file` against allowed type/action pairs, actual path, project and destination. Desktop may send `entity_type` as `Unknown`. Return `{ value: boolean }` after checking the import.

## Publisher

- Compare `PublisherApp`, `PublisherOverview` and `PublisherExecutor` with the host driver. Check template resolution, configuration, filename/save responses, item hierarchy, actions and phase requests. Desktop runs phases across enabled items and reverses cleanup. Retry can re-enter save and replay phases. Return `{ context, result: { status, message } }`. Preserve the shared context while keeping authoritative state in the driver.
- Freeze a plan per stable source ID. Recheck live identity, ranges, dependencies, approved presets, canonical paths and version ownership before side effects. Distinguish project save, queued media, verified outputs, PublishFiles, Version, attachments and workfile version-up. A completed queue submission proves only acceptance.
- Validate registry calls at the serialized request boundary against the pinned generated SDK. Check field casing, content type, file bytes, filename and response IDs. Use the deployed filetype vocabulary since Loader dispatch depends on it. Treat missing resources and unavailable routes separately.
- For durable writes, record intent, result IDs and file identity. Reconcile uncertain outcomes against the server or host. Stop for inspection if the outcome cannot be proven. Avoid repeating successful work or deleting existing outputs during retry. Keep rehearsal isolated from production registrations.
- Test malformed requests, two simultaneous rooms, close during a write, stale source, canceled or partial render, lost response, restart, partial registration and upload retry. Use injected fixtures for routine tests. Distinguish offline evidence from an explicitly authorized sandbox run.
