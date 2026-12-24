import { useQuery } from "@tanstack/react-query";
import { Check, Eye, LoaderCircle, Pencil, Sparkles, X } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { errorMessage, newIdempotencyKey, playlistApi } from "../lib/api";
import {
  DEFAULT_RESULT_POLICY,
  formatMqlError,
  insertAtSelection,
  MQL_SCOPE_LABELS,
  RESULT_ORDERS,
  SMART_PLAYLIST_TEMPLATES,
  type SmartPlaylistTemplate,
} from "../lib/dynamicPlaylists";
import { notify } from "../lib/toast";
import type {
  DynamicPlaylistDefinition,
  DynamicPlaylistOrder,
  DynamicPlaylistResultPolicy,
  MqlField,
  MqlValidation,
  PlaylistEvaluationPage,
} from "../lib/types";

type Props = {
  mode: "create" | "edit";
  definition?: DynamicPlaylistDefinition;
  onClose: () => void;
  onSaved: (result: { playlistId: string; revision: number }) => void;
};

function parseMaxTracks(value: string): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 1000 ? parsed : null;
}

export function SmartPlaylistModal({ mode, definition, onClose, onSaved }: Props) {
  const editing = mode === "edit";
  const initialPolicy = definition?.resultPolicy ?? DEFAULT_RESULT_POLICY;
  const [title, setTitle] = useState(definition?.title ?? "");
  const [description, setDescription] = useState(definition?.description ?? "");
  const [visibility, setVisibility] = useState<"private" | "public">(definition?.visibility ?? "private");
  const [mqlQuery, setMqlQuery] = useState(definition?.mqlQuery ?? "");
  const [order, setOrder] = useState<DynamicPlaylistOrder>(initialPolicy.order);
  const [maxTracks, setMaxTracks] = useState(String(initialPolicy.maxTracks));
  const [debouncedQuery, setDebouncedQuery] = useState(definition?.mqlQuery ?? "");
  const [manualValidation, setManualValidation] = useState<{
    query: string;
    validation: MqlValidation;
  } | null>(null);
  const [validating, setValidating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<PlaylistEvaluationPage | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [pendingTemplate, setPendingTemplate] = useState<SmartPlaylistTemplate | null>(null);
  const queryRef = useRef<HTMLTextAreaElement>(null);
  const createAttempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const previewInputs = useRef({
    title,
    description,
    visibility,
    mqlQuery,
    order,
    maxTracks,
  });

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose, saving]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(mqlQuery), 400);
    return () => window.clearTimeout(timer);
  }, [mqlQuery]);

  useEffect(() => {
    const previous = previewInputs.current;
    if (
      previous.title === title &&
      previous.description === description &&
      previous.visibility === visibility &&
      previous.mqlQuery === mqlQuery &&
      previous.order === order &&
      previous.maxTracks === maxTracks
    ) {
      return;
    }
    previewInputs.current = { title, description, visibility, mqlQuery, order, maxTracks };
    setPreview(null);
    setPreviewError(null);
  }, [title, description, visibility, mqlQuery, order, maxTracks]);

  const fieldRegistry = useQuery({
    queryKey: ["mql-fields"],
    queryFn: () => playlistApi.mqlFields(),
    staleTime: Infinity,
    retry: false,
  });

  const liveValidation = useQuery({
    queryKey: ["mql-validation", debouncedQuery],
    queryFn: () => playlistApi.validateMql(debouncedQuery),
    enabled: debouncedQuery.trim().length > 0,
    staleTime: 60_000,
    retry: false,
  });

  const currentValidation =
    manualValidation?.query === mqlQuery
      ? manualValidation.validation
      : debouncedQuery === mqlQuery
        ? (liveValidation.data ?? null)
        : null;
  const queryChecking =
    mqlQuery.trim().length > 0 && (debouncedQuery !== mqlQuery || liveValidation.isFetching || validating);
  const maxTracksError = parseMaxTracks(maxTracks) === null ? "Use a whole number from 1 to 1000." : null;
  const queryIsValid = Boolean(currentValidation?.valid);
  const canSubmit =
    Boolean(title.trim()) &&
    Boolean(mqlQuery.trim()) &&
    !maxTracksError &&
    queryIsValid &&
    !saving &&
    !queryChecking;

  const fields = fieldRegistry.data?.fields ?? [];
  const groupedFields = useMemo(() => {
    const groups = new Map<string, MqlField[]>();
    for (const field of fields) {
      const scope = field.scope ?? "catalog";
      const current = groups.get(scope) ?? [];
      current.push(field);
      groups.set(scope, current);
    }
    return ["catalog", "current_listener", "community"]
      .map((scope) => ({
        scope,
        label: MQL_SCOPE_LABELS[scope as keyof typeof MQL_SCOPE_LABELS] ?? scope,
        fields: groups.get(scope) ?? [],
      }))
      .filter((group) => group.fields.length > 0);
  }, [fields]);

  function applyTemplate(template: SmartPlaylistTemplate) {
    setMqlQuery(template.mqlQuery);
    setOrder(template.order);
    setMaxTracks(String(template.maxTracks));
    setManualValidation(null);
    setPendingTemplate(null);
  }

  function chooseTemplate(template: SmartPlaylistTemplate) {
    if (mqlQuery.trim() && mqlQuery.trim() !== template.mqlQuery.trim()) {
      setPendingTemplate(template);
      return;
    }
    applyTemplate(template);
  }

  function insertField(field: MqlField) {
    const node = queryRef.current;
    const start = node?.selectionStart ?? mqlQuery.length;
    const end = node?.selectionEnd ?? start;
    const before = mqlQuery.slice(0, start);
    const after = mqlQuery.slice(end);
    const prefix = before && !/[\s([\]]$/.test(before) ? " " : "";
    const suffix = !after || !/^[\s,.)\]]/.test(after) ? " " : "";
    const next = insertAtSelection(mqlQuery, start, end, `${prefix}${field.name}${suffix}`);
    setMqlQuery(next.value);
    requestAnimationFrame(() => {
      queryRef.current?.focus();
      queryRef.current?.setSelectionRange(next.caret, next.caret);
    });
  }

  async function validateCurrent(): Promise<MqlValidation | null> {
    if (!mqlQuery.trim()) {
      setFormError("Add a query so the playlist knows which songs to gather.");
      return null;
    }
    setValidating(true);
    setFormError(null);
    try {
      const validation = await playlistApi.validateMql(mqlQuery);
      setManualValidation({ query: mqlQuery, validation });
      return validation;
    } catch (error) {
      setFormError(errorMessage(error));
      return null;
    } finally {
      setValidating(false);
    }
  }

  async function runPreview() {
    if (!title.trim() || !mqlQuery.trim() || maxTracksError) {
      setPreviewError("Add a name, a query, and a valid result limit first.");
      return;
    }
    const parsedMaxTracks = parseMaxTracks(maxTracks);
    if (parsedMaxTracks === null) return;
    setPreviewing(true);
    setPreviewError(null);
    setPreview(null);
    try {
      const policy: DynamicPlaylistResultPolicy = {
        order,
        maxTracks: parsedMaxTracks,
      };
      const result = await playlistApi.previewDynamic({
        title: title.trim(),
        description: description.trim() || null,
        visibility,
        isActive: definition?.isActive ?? true,
        mqlVersion: "mql/1",
        mqlQuery,
        resultPolicy: policy,
        mode: "explicit",
        pageSize: 5,
      });
      setPreview(result);
    } catch (error) {
      setPreviewError(errorMessage(error));
    } finally {
      setPreviewing(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || !title.trim() || maxTracksError) return;
    const validation = await validateCurrent();
    if (!validation?.valid) return;
    const parsedMaxTracks = parseMaxTracks(maxTracks);
    if (parsedMaxTracks === null) return;
    setSaving(true);
    setFormError(null);
    const policy: DynamicPlaylistResultPolicy = { order, maxTracks: parsedMaxTracks };
    try {
      if (editing && definition) {
        const updated = await playlistApi.update(definition.id, {
          revision: definition.revision,
          title: title.trim(),
          description: description.trim() || null,
          visibility,
          mqlQuery,
          resultPolicy: policy,
        });
        notify("Smart playlist updated", "Your new rule is saved.", "success");
        onSaved({ playlistId: definition.id, revision: updated.revision });
      } else {
        const body = {
          title: title.trim(),
          description: description.trim() || null,
          visibility,
          isActive: true,
          mqlVersion: "mql/1" as const,
          mqlQuery,
          resultPolicy: policy,
        };
        const fingerprint = JSON.stringify(body);
        if (!createAttempt.current || createAttempt.current.fingerprint !== fingerprint) {
          createAttempt.current = { fingerprint, key: newIdempotencyKey() };
        }
        const created = await playlistApi.createDynamic(body, createAttempt.current.key);
        createAttempt.current = null;
        notify("Smart playlist created", `${body.title} is now evaluating for you.`, "success");
        onSaved({ playlistId: created.playlistId, revision: created.revision });
      }
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        className="modal modal--wide"
        role="dialog"
        aria-modal="true"
        aria-label={editing ? "Edit smart playlist" : "New smart playlist"}
      >
        <header className="modal__header">
          <div>
            <span className="eyebrow eyebrow--muted">{editing ? "Tune the rule" : "Build a rule"}</span>
            <h2>
              {editing ? <Pencil size={22} /> : <Sparkles size={22} />}{" "}
              {editing ? "Edit smart playlist" : "New smart playlist"}
            </h2>
          </div>
          <button
            type="button"
            className="icon-button icon-button--soft"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>

        <form className="modal-form smart-playlist-form" onSubmit={(event) => void submit(event)}>
          <label className="field">
            <span className="field__label">Name</span>
            <input
              className="input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Late-night favorites"
              maxLength={200}
              autoFocus
            />
          </label>

          <label className="field">
            <span className="field__label">
              Description <span className="field__optional">optional</span>
            </span>
            <textarea
              className="input textarea"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="What should this smart playlist gather?"
              rows={2}
              maxLength={2000}
            />
          </label>

          <div className="field">
            <span className="field__label">Who can see it?</span>
            <div className="choice-row">
              <button
                type="button"
                className={`choice-card ${visibility === "private" ? "is-active" : ""}`}
                onClick={() => setVisibility("private")}
              >
                <span>
                  <strong>Private</strong>
                  <small>Only you</small>
                </span>
              </button>
              <button
                type="button"
                className={`choice-card ${visibility === "public" ? "is-active" : ""}`}
                onClick={() => setVisibility("public")}
              >
                <span>
                  <strong>Public</strong>
                  <small>Anyone on this server</small>
                </span>
              </button>
            </div>
          </div>

          <div className="field">
            <span className="field__label">
              Query <span className="field__optional">MQL / 1</span>
            </span>
            <fieldset className="smart-template-row" aria-label="Query templates">
              {SMART_PLAYLIST_TEMPLATES.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  className="smart-template"
                  title={template.description}
                  onClick={() => chooseTemplate(template)}
                >
                  {template.label}
                </button>
              ))}
            </fieldset>
            {pendingTemplate ? (
              <div className="smart-template-confirm" role="status">
                <span>Replace the current query with “{pendingTemplate.label}”?</span>
                <button type="button" className="text-button" onClick={() => applyTemplate(pendingTemplate)}>
                  Replace query
                </button>
                <button
                  type="button"
                  className="text-button text-button--quiet"
                  onClick={() => setPendingTemplate(null)}
                >
                  Keep mine
                </button>
              </div>
            ) : null}
            <textarea
              ref={queryRef}
              className="input textarea mql-input"
              value={mqlQuery}
              onChange={(event) => {
                setMqlQuery(event.target.value);
                setManualValidation(null);
              }}
              placeholder="artist.name = 'Björk' and preference.rating >= 4"
              rows={4}
              maxLength={2000}
              spellCheck={false}
              autoCapitalize="off"
              aria-label="MQL query"
            />
            <span className="field__hint">
              A predicate, not SQL: use <code>and</code>, <code>or</code>, <code>not</code>, comparisons,{" "}
              <code>in</code>, <code>contains</code> and <code>starts_with</code>. No ORDER BY or LIMIT.
            </span>

            <details className="mql-help">
              <summary>Fields and syntax</summary>
              <p className="field__hint">
                Click a field to insert it at the caret. Preference and history fields are evaluated only for
                your account.
              </p>
              {fieldRegistry.isLoading ? (
                <span className="field__hint">Loading fields…</span>
              ) : fieldRegistry.isError ? (
                <span className="field__hint">
                  The field list is unavailable. You can still type a query.
                </span>
              ) : (
                <div className="mql-field-groups">
                  {groupedFields.map((group) => (
                    <div key={group.scope} className="mql-field-group">
                      <span className="mql-field-group__label">{group.label}</span>
                      <div className="mql-field-list">
                        {group.fields.map((field) => (
                          <button
                            key={field.name}
                            type="button"
                            className="mql-field"
                            title={`${field.kind}${field.nullable ? " (nullable)" : ""} — ${field.description}`}
                            onClick={() => insertField(field)}
                          >
                            {field.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </details>

            <div className="mql-validation" aria-live="polite">
              {mqlQuery.trim() ? (
                validating || queryChecking ? (
                  <span className="mql-validation__checking">
                    <LoaderCircle size={14} className="spin" /> Checking query…
                  </span>
                ) : currentValidation?.valid ? (
                  <span className="mql-validation__valid">
                    <Check size={14} /> Query is valid.
                  </span>
                ) : currentValidation ? (
                  <ul className="mql-validation__errors" role="alert">
                    {currentValidation.errors.map((error) => (
                      <li key={`${error.code}-${error.start}-${error.end}`}>
                        {formatMqlError(mqlQuery, error)}
                      </li>
                    ))}
                  </ul>
                ) : liveValidation.isError ? (
                  <span className="mql-validation__error">{errorMessage(liveValidation.error)}</span>
                ) : null
              ) : null}
            </div>
          </div>

          <div className="smart-policy-grid">
            <label className="field">
              <span className="field__label">Result order</span>
              <select
                className="input"
                value={order}
                onChange={(event) => setOrder(event.target.value as DynamicPlaylistOrder)}
              >
                {RESULT_ORDERS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field__label">Maximum songs</span>
              <input
                className="input"
                type="number"
                inputMode="numeric"
                min={1}
                max={1000}
                step={1}
                value={maxTracks}
                onChange={(event) => setMaxTracks(event.target.value)}
                aria-invalid={Boolean(maxTracksError) || undefined}
              />
              {maxTracksError ? (
                <span className="field__hint field__hint--error">{maxTracksError}</span>
              ) : (
                <span className="field__hint">1–1000. The cap applies to the whole evaluation.</span>
              )}
            </label>
          </div>

          <div className="smart-preview">
            <button
              type="button"
              className="button button--quiet button--small"
              onClick={() => void runPreview()}
              disabled={previewing || saving}
            >
              {previewing ? <LoaderCircle size={15} className="spin" /> : <Eye size={15} />}
              Preview matches
            </button>
            {preview ? (
              <div className="smart-preview__result">
                <strong>
                  {preview.resultCount === 1 ? "1 matching song" : `${preview.resultCount} matching songs`}
                </strong>
                {preview.hasMoreMatches ? <span> · more matches exist beyond the cap</span> : null}
                {preview.items.length > 0 ? (
                  <span className="smart-preview__titles">
                    {preview.items
                      .slice(0, 5)
                      .map((item) => item.title)
                      .join(" · ")}
                  </span>
                ) : null}
              </div>
            ) : null}
            {previewError ? (
              <span className="form-notice form-notice--error" role="alert">
                {previewError}
              </span>
            ) : null}
          </div>

          {formError ? (
            <div className="form-notice form-notice--error" role="alert">
              {formError}
            </div>
          ) : null}

          <div className="modal__actions">
            <button type="button" className="button button--quiet" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button
              type="button"
              className="button button--quiet"
              onClick={() => void validateCurrent()}
              disabled={saving || validating || !mqlQuery.trim()}
            >
              {validating ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}
              Validate
            </button>
            <button type="submit" className="button button--primary" disabled={!canSubmit}>
              {saving ? (
                <LoaderCircle size={17} className="spin" />
              ) : editing ? (
                <Pencil size={16} />
              ) : (
                <Sparkles size={17} />
              )}
              {editing ? "Save changes" : "Create smart playlist"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
