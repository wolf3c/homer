import { createContext, forwardRef, useCallback, useContext, useEffect, useLayoutEffect, type RefObject } from 'react';
import { useAuiState } from '@assistant-ui/react';
import { LexicalComposerInput, type LexicalComposerInputProps } from '@assistant-ui/react-lexical';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { mergeRegister } from '@lexical/utils';
import { $addUpdateTag, $getRoot, $getSelection, $isRangeSelection, COMMAND_PRIORITY_CRITICAL, DROP_COMMAND, KEY_DOWN_COMMAND, PASTE_COMMAND, SKIP_SCROLL_INTO_VIEW_TAG, type LexicalEditor } from 'lexical';
import { mobileView } from './web-connection-client';
import {SkillChip,SkillDraftPlugin,skillFormatter} from './homer-skill-picker';
import type {DraftSkill} from './conversation-client';
import './homer-composer-input.css';

// The thread owns this callback; the mounted Lexical editor supplies focus.
export const ComposerInputFocusContext = createContext<RefObject<((atEnd?:boolean) => void) | null> | null>(null);
export function useComposerInputFocus() {
  const focus = useContext(ComposerInputFocusContext);
  return useCallback((atEnd?:boolean) => { focus?.current?.(atEnd); }, [focus]);
}

function HomerFocusPlugin() {
  const [editor] = useLexicalComposerContext();
  const focus = useContext(ComposerInputFocusContext);
  useLayoutEffect(() => {
    if (!focus) return;
    const focusEditor = (atEnd?:boolean) => {
      if (!editor.isEditable()) return;
      // Lexical restores its caret (or selects the end), focuses with
      // preventScroll, and skips its separate caret scroll for this update.
      editor.update(() => {
        $addUpdateTag(SKIP_SCROLL_INTO_VIEW_TAG);
        if (atEnd === true) $getRoot().selectEnd();
        editor.focus();
      }, { discrete: true });
      // Restoring the Lexical selection may leave DOM focus in the previous frame.
      const root = editor.getRootElement();
      if (root && !root.contains(root.ownerDocument.activeElement)) root.focus({ preventScroll: true });
    };
    focus.current = focusEditor;
    return () => { if (focus.current === focusEditor) focus.current = null; };
  }, [editor, focus]);
  return null;
}

export type HomerComposerInputProps = Omit<LexicalComposerInputProps,
  'children' | 'onKeyDown' | 'onPaste' | 'onDrop' | 'submitMode' | 'formatter' | 'directivePluginProps' | 'directiveChip'> & {
  disabled?: boolean;
  skillEditor?:RefObject<LexicalEditor|null>;
  skillPopover?:RefObject<HTMLElement|null>;
  onSkillsChange?:(skills:DraftSkill[]|undefined)=>void;
  /** Native events run before Lexical. preventDefault() consumes the event. */
  onKeyDown?: (event: KeyboardEvent) => void;
  onPaste?: (event: ClipboardEvent) => void;
  onDrop?: (event: DragEvent) => void;
  onFiles?: (files: File[],source:'paste'|'drop') => void;
};

function HomerInputPlugin({ disabled = false, onKeyDown, onPaste, onDrop, onFiles, skillPopover }: HomerComposerInputProps) {
  const [editor] = useLexicalComposerContext();
  const runtimeDisabled = useAuiState(s => !!(s.thread.isDisabled || s.composer.dictation?.inputDisabled));
  const blocked = disabled || runtimeDisabled;
  useEffect(() => {
    const root = editor.getRootElement();
    // Lexical renders contentEditable=false before tabIndex=-1. Set the latter
    // first to avoid a transient blur. Lexical removes it when editing resumes.
    if (blocked && root?.isContentEditable && root === root.ownerDocument.activeElement) root.tabIndex = -1;
    editor.setEditable(!blocked);
  }, [editor, blocked]);
  useEffect(() => mergeRegister(
    editor.registerCommand(KEY_DOWN_COMMAND, event => {
      if (blocked) return true;
      // Never submit the Enter used to confirm a Chinese/Japanese composition.
      if (editor.isComposing() || event.isComposing || event.keyCode === 229) return false;
      onKeyDown?.(event);
      if (event.defaultPrevented) return true;
      const popup=skillPopover?.current;
      if(popup&&!popup.hidden&&!event.shiftKey&&
        !event.metaKey&&!event.altKey&&!event.ctrlKey){
        const hasOption=!!popup.querySelector('[role=option]');
        if(event.key==='Tab'&&!hasOption)return true;
        if(event.key==='Enter'){
          if(hasOption)return false;
          const selection=$getSelection();
          if(mobileView&&$isRangeSelection(selection)){
            event.preventDefault();
            selection.insertParagraph();
            return true;
          }
        }
      }
      if (!mobileView && event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const form = editor.getRootElement()?.closest('form');
        if (form) {
          event.preventDefault();
          if (!event.repeat) form.requestSubmit();
          return true;
        }
      }
      return false;
    }, COMMAND_PRIORITY_CRITICAL),
    editor.registerCommand(PASTE_COMMAND, event => {
      if (blocked) { event?.preventDefault(); return true; }
      if (!(event instanceof ClipboardEvent)) return false;
      onPaste?.(event);
      if (event.defaultPrevented) return true;
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length && onFiles) { event.preventDefault(); const text=event.clipboardData?.getData('text/plain');if(text)$getSelection()?.insertRawText(text);onFiles(files,'paste'); return true; }
      if(event.clipboardData?.types.includes('text/plain')){
        event.preventDefault();
        $getSelection()?.insertRawText(event.clipboardData.getData('text/plain'));
        return true;
      }
      return false;
    }, COMMAND_PRIORITY_CRITICAL),
    editor.registerCommand(DROP_COMMAND, event => {
      if (blocked) { event.preventDefault(); return true; }
      onDrop?.(event);
      if (event.defaultPrevented) return true;
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length && onFiles) { event.preventDefault(); onFiles(files,'drop'); return true; }
      return false;
    }, COMMAND_PRIORITY_CRITICAL),
  ), [editor, blocked, onKeyDown, onPaste, onDrop, onFiles, skillPopover]);
  return null;
}

/** Requires the same assistant-ui runtime/ComposerPrimitive.Root as the old input.
 * Official SyncPlugin owns text <-> runtime synchronization, including setText
 * draft restoration and clearing after send. PlainTextExtension accepts text,
 * not rich HTML/embedded attachments; files travel through onFiles separately.
 * Events above are native Lexical events; refs point to the outer div, not a textarea.
 * Desktop Enter requests the containing form. Mobile Enter and Shift+Enter insert a line break.
 */
export const HomerComposerInput = forwardRef<HTMLDivElement, HomerComposerInputProps>(
  function HomerComposerInput({ disabled = false, onKeyDown, onPaste, onDrop, onFiles, className, onDragOver, skillEditor, skillPopover, onSkillsChange, ...props }, ref) {
    return <LexicalComposerInput {...props} ref={ref} submitMode="none" formatter={skillFormatter} directiveChip={SkillChip}
      className={['homer-composer-input', className].filter(Boolean).join(' ')}
      aria-disabled={disabled || undefined}
      onDragOver={event => {
        onDragOver?.(event);
        if (onFiles && Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
      }}>
      <HomerFocusPlugin />
      {skillEditor&&onSkillsChange&&<SkillDraftPlugin editorRef={skillEditor} onChange={onSkillsChange}/>}
      <HomerInputPlugin skillPopover={skillPopover} disabled={disabled} onKeyDown={onKeyDown} onPaste={onPaste} onDrop={onDrop} onFiles={onFiles} />
    </LexicalComposerInput>;
  },
);
