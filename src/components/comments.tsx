import type { ComponentChildren, TargetedEvent, VNode } from 'preact'

import type { CommentCoreFragment, CommentRepliesQuery, CommentSort, CommentsQuery } from '../generated/graphql'

import type { RydComment, RydCommentSort } from '../ryd-comments'

import { css } from '@emotion/react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useClient, useMutation, useQuery } from 'urql'

import {
  formatCommentLanguageName,
  resolvePreferredCommentLanguages,
  shouldOfferCommentTranslation,
  translateCommentCached,
} from '../comments/translate'
import { reactionCount } from '../comments/reaction-count'
import { firstCreatorReply, replyLabel } from '../comments/reply-branch'
import { useCommentSearch } from '../comments/use-comment-search'
import { discussionView } from '../comments/views'
import { gql } from '../generated'
import { Close, Comments as RepliesIcon, CreatorHeart as Heart, Dislike, ExpandLess, ExpandMore, Like, Pin, Sort } from './symbols'
import { fetchRydComments, fetchRydReplies } from '../ryd-comments'
import { useSession } from '../session'
import { getSettings, subscribeSettings, useSetting } from '../settings'
import type { CommentProfileAuthor } from './comment-profile-card'
import { CommentProfileCard } from './comment-profile-card'
import { CommentTools } from './comment-tools'
import { CreatorLink } from './creator-link'
import { DataFailure, lineFor } from './data-failure'
import { type CustomEmoji, EmojiButton } from './emoji-button'
import { formatAgo, formatCompact } from './format'
import { insertAtCursor } from './insert-at-cursor'
import { showToast } from './ui/toast'
import { ReadMore } from './read-more'
import { RichText } from './rich-text'
import { Menu, MenuItem } from './ui/menu'
import { EMPTY_PAGES_LIMIT } from '../feeds/filter'
import { FeedSentinel, useInfiniteFeed } from './use-infinite-feed'
import { VerifiedBadge } from './verified-badge'
import { askToSignIn, signIn } from '../sign-in'

type CommentPage = CommentsQuery['comments']
type RepliesPage = CommentRepliesQuery['commentReplies']
type CommentNode = CommentCoreFragment & { replies?: readonly CommentNode[] | null }

import { COMMENTS_QUERY } from './comments-query'
export { COMMENTS_QUERY }

const POST_COMMENTS_QUERY = gql(`
  query PostComments($postId: ID!, $channelId: ID!, $sort: CommentSort, $cursor: String) {
    postComments(postId: $postId, channelId: $channelId, sort: $sort, cursor: $cursor) { ...CommentPageFields }
  }
`)

const RATE_COMMENT = gql(`
  mutation RateComment($actionsToken: String!, $status: LikeStatus!) {
    rateComment(actionsToken: $actionsToken, status: $status) {
      id
      isLiked
      isDisliked
    }
  }
`)

const POST_COMMENT = gql(`
  mutation PostComment($videoId: ID!, $text: String!) {
    postComment(videoId: $videoId, text: $text)
  }
`)

const COMMENT_ON_POST = gql(`
  mutation CommentOnPost($postId: ID!, $channelId: ID!, $text: String!) {
    commentOnPost(postId: $postId, channelId: $channelId, text: $text)
  }
`)

const REPLY_TO_COMMENT = gql(`
  mutation ReplyToComment($actionsToken: String!, $text: String!) {
    replyToComment(actionsToken: $actionsToken, text: $text)
  }
`)

const TRANSLATE_COMMENT_QUERY = gql(`
  query TranslateComment($text: String!, $targetLanguage: String!) {
    translateComment(text: $text, targetLanguage: $targetLanguage)
  }
`)

const style = css`
  margin-top: 2.4rem;

  .heading-row {
    display: flex;
    align-items: center;
    gap: 3.2rem;
    margin-bottom: 2.4rem;
  }

  .heading {
    margin: 0;
    font-size: 2rem;
    font-weight: 700;
    line-height: 2.8rem;
    color: var(--text-primary);
  }

  .sort {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: 2.4rem;
  }

  .comment {
    position: relative;
    display: flex;
    align-items: flex-start;
  }

  .comment-lead {
    position: relative;
    container: comment / inline-size;
  }

  .comment.has-replies > .body > .comment-lead::before,
  .reply-row.has-replies > .body > .comment-lead::before {
    content: '';
    position: absolute;
    top: var(--thread-stem-top);
    left: calc(var(--thread-x) - 0.75px);
    bottom: calc(var(--thread-stem-gap) * -1);
    width: var(--thread-collapsed-w);
    border-left: 1.5px solid var(--border);
    border-bottom: 1.5px solid var(--border);
    border-bottom-left-radius: var(--thread-elbow-r);
    pointer-events: none;
    transition: border-color 0.15s ease;
  }

  .comment.has-replies:has(> .body > .replies-block.expanded) > .body > .comment-lead::before,
  .reply-row.has-replies:has(> .body > .replies-block.expanded) > .body > .comment-lead::before {
    bottom: -0.8rem;
    width: 0;
    border-bottom: none;
    border-bottom-left-radius: 0;
  }

  .comment.has-replies:has(> .body > .replies-block.expanded > .reply-list > .reply-rows > .thread-line:hover) > .body > .comment-lead::before,
  .comment.has-replies:has(> .body > .replies-block.expanded > .reply-list > .reply-rows > .thread-line:focus-visible) > .body > .comment-lead::before,
  .reply-row.has-replies:has(> .body > .replies-block.expanded > .reply-list > .reply-rows > .thread-line:hover) > .body > .comment-lead::before,
  .reply-row.has-replies:has(> .body > .replies-block.expanded > .reply-list > .reply-rows > .thread-line:focus-visible) > .body > .comment-lead::before {
    border-color: var(--text-primary);
  }

  .avatar {
    flex: none;
    width: 4rem;
    height: 4rem;
    border-radius: 50%;
    overflow: hidden;
    background: var(--bg-chip);
  }

  .avatar img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .avatar.fallback {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--text-primary);
    font-size: 1.6rem;
    font-weight: 500;
  }

  .avatar-btn {
    padding: 0;
    border: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }

  .avatar-btn:focus-visible {
    outline: 2px solid var(--accent-focus, var(--accent));
    outline-offset: 2px;
  }

  .comment > .body {
    flex: 1;
    min-width: 0;
    margin-left: 1.6rem;
    --thread-x: -3.6rem;
    --thread-elbow-w: 3.1rem;
    --thread-collapsed-w: 2rem;
    --thread-elbow-r: 1.2rem;
    --thread-stem-top: 4.4rem;
    --thread-stem-gap: 2.4rem;
    --thread-more-h: 2rem;
  }

  .pinned {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    margin-bottom: 0.4rem;
    font-size: 1.2rem;
    line-height: 1.6rem;
    color: var(--text-secondary);
  }

  .pinned svg {
    flex: none;
  }

  .byline {
    display: flex;
    align-items: baseline;
    flex-wrap: nowrap;
    gap: 0.6rem;
    min-width: 0;
  }

  .author {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    min-width: 0;
    max-width: 100%;
    font-size: 1.3rem;
    font-weight: 500;
    color: var(--text-primary);
  }

  .name-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .author svg,
  .reply-row .name svg {
    flex: none;
  }

  .member-badge {
    flex: none;
    align-self: center;
    width: 1.4rem;
    height: 1.4rem;
  }

  .age {
    flex: none;
    white-space: nowrap;
    font-size: 1.2rem;
    color: var(--text-secondary);
  }

  .comment-text {
    margin-top: 0.2rem;
  }

  .text {
    font-size: 1.4rem;
    line-height: 2rem;
    color: var(--text-primary);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .read-more {
    margin-top: 0.4rem;
  }

  .translate-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.6rem;
    margin-top: 0.4rem;
  }

  .translate-toggle {
    padding: 0;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1.8rem;
    cursor: pointer;
  }

  .translate-toggle:hover:not(:disabled),
  .translate-toggle:focus-visible {
    color: var(--text-primary);
    text-decoration: underline;
  }

  .translate-toggle:disabled {
    opacity: 0.7;
    cursor: default;
  }

  .translate-flag {
    display: inline-flex;
    align-items: center;
    color: var(--text-secondary);
  }

  .translate-credit {
    font-size: 1.2rem;
    line-height: 1.8rem;
    color: var(--text-secondary);
  }

  .actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin-top: 0.4rem;
  }

  .action {
    flex: none;
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 3.2rem;
    height: 3.2rem;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .action:hover {
    background: var(--bg-hover);
  }

  .like-count,
  .dislike-count {
    margin-left: -0.4rem;
    font-size: 1.2rem;
    color: var(--text-secondary);
  }

  .reply {
    flex: none;
    height: 3.2rem;
    padding: 0 0.8rem;
    border: none;
    border-radius: 1.6rem;
    background: transparent;
    color: var(--text-primary);
    font-size: 1.2rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .reply:hover {
    background: var(--bg-hover);
  }

  .replies.branch-count {
    gap: 0.45rem;
    height: 3.2rem;
    margin: 0;
    padding: 0 0.7rem 0 1rem;
    max-width: 100%;
    white-space: nowrap;
    border-radius: 1.6rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.2rem;
    font-variant-numeric: tabular-nums;
  }

  .replies.branch-count:is(:hover, :focus-visible) { background: var(--bg-chip-hover); }
  html[data-theme='dark'] & .branch-count > svg:first-of-type { color: #fff; }

  .has-replies:not(:has(> .body > .replies-block.expanded)) > .body > .comment-lead:has(.branch-count)::before {
    bottom: 1.6rem;
  }

  @container comment (max-width: 34rem) {
    .actions { gap: 0.2rem; }
    .actions .action { width: 2.8rem; }
    .actions .reply { padding-inline: 0.6rem; }
    .actions .branch-count { gap: 0.3rem; padding-inline: 0.6rem; }
  }

  @container comment (max-width: 29rem) {
    .actions .branch-count svg:last-of-type { display: none; }
    .actions .reply { padding-inline: 0.4rem; }
    .actions .branch-count { padding-inline: 0.65rem; }
  }

  @container comment (max-width: 17rem) {
    .actions { gap: 0; }
    .actions .action { width: 2.4rem; }
    .actions .creator-heart { width: 2rem; }
    .actions .like-count,
    .actions .dislike-count {
      margin: 0;
      font-size: 1.05rem;
    }
  }

  .show-more {
    margin-top: 2.4rem;
    height: 3.6rem;
    padding: 0 1.6rem;
    border: none;
    border-radius: 1.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .show-more:hover {
    background: var(--bg-chip-hover);
  }

  .show-more:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .composer {
    display: flex;
    align-items: flex-start;
    gap: 1.6rem;
    margin-top: 1.2rem;
  }

  .composer.top {
    margin: 0 0 2.4rem;
  }

  .composer-avatar {
    flex: none;
    width: 2.4rem;
    height: 2.4rem;
    font-size: 1.1rem;
    transition:
      width 0.2s cubic-bezier(0.2, 0, 0, 1),
      height 0.2s cubic-bezier(0.2, 0, 0, 1),
      font-size 0.2s cubic-bezier(0.2, 0, 0, 1);
  }

  .composer.top .composer-avatar {
    width: 3.6rem;
    height: 3.6rem;
    font-size: 1.4rem;
  }

  .composer.top.active .composer-avatar {
    width: 4rem;
    height: 4rem;
    font-size: 1.6rem;
  }

  .composer-main {
    flex: 1;
    min-width: 0;
  }

  .composer-field {
    position: relative;
    border-bottom: 1px solid var(--border);
    padding-bottom: 0.4rem;
  }

  .composer-field::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: var(--text-primary);
    transform: scaleX(0);
    transform-origin: center;
    transition: transform 0.2s cubic-bezier(0.2, 0, 0, 1);
    pointer-events: none;
  }

  .composer-field:focus-within::after {
    transform: scaleX(1);
  }

  .composer-input {
    display: block;
    width: 100%;
    min-height: 2.8rem;
    padding: 0.2rem 0;
    border: none;
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-size: 1.4rem;
    line-height: 2rem;
    resize: none;
    overflow-y: hidden;
  }

  .composer-input:focus {
    outline: none;
  }

  .composer-input::placeholder {
    color: var(--text-secondary);
  }

  .composer-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    margin-top: 0.8rem;
  }

  .composer-buttons {
    display: flex;
    align-items: center;
    gap: 0.8rem;
  }

  .creator-heart {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 2.4rem;
    height: 2.4rem;
  }

  .heart-avatar {
    display: block;
    width: 1.8rem;
    height: 1.8rem;
    border-radius: 50%;
    object-fit: cover;
  }

  .heart-mark {
    position: absolute;
    right: 0;
    bottom: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.2rem;
    height: 1.2rem;
    border-radius: 50%;
    background: var(--bg-base);
  }

  .reply-row > .body {
    flex: 1;
    min-width: 0;
    margin-left: 0;
    --thread-x: -2.4rem;
    --thread-elbow-w: 1.9rem;
    --thread-collapsed-w: 1rem;
    --thread-elbow-r: 1rem;
    --thread-stem-top: 2.8rem;
    --thread-stem-gap: 2.4rem;
    --thread-more-h: 2rem;
  }

  .reply-row .actions {
    margin-top: 0.2rem;
  }

  .composer-cancel,
  .composer-send {
    height: 3.6rem;
    padding: 0 1.6rem;
    border: none;
    border-radius: 1.8rem;
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
  }

  .composer-cancel {
    background: transparent;
    color: var(--text-primary);
  }

  .composer-cancel:hover:not(:disabled) {
    background: var(--bg-hover);
  }

  .composer-send {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .composer-send:hover:not(:disabled) {
    background: var(--bg-inverse-hover);
  }

  .composer-send:disabled,
  .composer-cancel:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .composer-prompt {
    display: block;
    margin: 0 0 2.4rem;
    padding: 0.8rem 0;
    border: none;
    background: transparent;
    color: var(--accent);
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
  }

  .replies-block {
    margin-top: 0.4rem;
  }

  .replies-block.expanded {
    margin-top: 0.8rem;
  }

  /* A disclosure rather than a label: it was inert text before, which read as a
     count that ought to be clickable and was not. The negative margin lines its
     text up with the comment's, as youtube.com does. */
  .replies {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    height: 4rem;
    margin-left: -1.6rem;
    padding: 0 1.6rem;
    border: none;
    border-radius: 2rem;
    background: transparent;
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .replies:hover {
    background: var(--bg-hover);
  }

  .reply-list {
    display: flex;
    flex-direction: column;
    margin-top: 0.8rem;
    padding-left: 0;
  }

  .replies-block.expanded > .reply-list {
    margin-top: 0;
  }

  .reply-rows {
    position: relative;
    display: flex;
    flex-direction: column;
  }

  .reply-rows + :not(.reply-rows) {
    margin-top: 1.6rem;
  }

  .thread-line {
    position: absolute;
    top: 0;
    bottom: 0;
    left: calc(var(--thread-x) - 1.1rem);
    width: 2.2rem;
    padding: 0;
    border: none;
    border-radius: 0.4rem;
    background: transparent;
    cursor: pointer;
  }

  .thread-line:focus-visible {
    outline: 2px solid var(--accent-focus, var(--accent));
    outline-offset: -2px;
  }

  .collapse-mark {
    position: absolute;
    left: 0;
    bottom: 0;
    display: grid;
    justify-content: center;
    width: 2.2rem;
    border-radius: 50%;
    background: var(--bg-chip);
    color: var(--text-secondary);
  }

  .collapse-mark svg + svg {
    margin-top: -1rem;
  }

  .thread-line:is(:hover, :focus-visible) .collapse-mark {
    color: var(--text-primary);
    background: var(--bg-chip-hover);
  }

  .reply-row {
    position: relative;
    display: flex;
    gap: 1.2rem;
  }

  .reply-row:has(+ .reply-row, + .reply-more) {
    padding-bottom: 1.6rem;
  }

  .reply-row::before {
    content: '';
    position: absolute;
    left: calc(var(--thread-x) - 0.75px);
    top: 0;
    width: var(--thread-elbow-w);
    height: 1.2rem;
    border-left: 1.5px solid var(--border);
    border-bottom: 1.5px solid var(--border);
    border-bottom-left-radius: var(--thread-elbow-r);
    pointer-events: none;
    transition: border-color 0.15s ease;
  }

  .reply-row:has(+ .reply-row, + .reply-more)::after {
    content: '';
    position: absolute;
    left: calc(var(--thread-x) - 0.75px);
    top: 0;
    bottom: 0;
    border-left: 1.5px solid var(--border);
    pointer-events: none;
    transition: border-color 0.15s ease;
  }

  .reply-more {
    position: relative;
  }

  .reply-more::before {
    content: '';
    position: absolute;
    left: calc(var(--thread-x) - 0.75px);
    top: 0;
    width: var(--thread-elbow-w);
    height: var(--thread-more-h);
    border-left: 1.5px solid var(--border);
    border-bottom: 1.5px solid var(--border);
    border-bottom-left-radius: var(--thread-elbow-r);
    pointer-events: none;
    transition: border-color 0.15s ease;
  }

  .reply-rows:has(> .thread-line:hover) > .reply-row::before,
  .reply-rows:has(> .thread-line:hover) > .reply-row:has(+ .reply-row, + .reply-more)::after,
  .reply-rows:has(> .thread-line:hover) > .reply-more::before,
  .reply-rows:has(> .thread-line:focus-visible) > .reply-row::before,
  .reply-rows:has(> .thread-line:focus-visible) > .reply-row:has(+ .reply-row, + .reply-more)::after,
  .reply-rows:has(> .thread-line:focus-visible) > .reply-more::before {
    border-color: var(--text-primary);
  }

  .reply-row .avatar {
    width: 2.4rem;
    height: 2.4rem;
    font-size: 1.1rem;
  }

  .reply-row .name {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    min-width: 0;
    max-width: 100%;
    font-size: 1.3rem;
    font-weight: 500;
    color: var(--text-primary);
    text-decoration: none;
  }

  .author.creator,
  .name.creator {
    padding: 0.2rem 0.6rem;
    border-radius: 1rem;
    background: var(--bg-inverse);
    color: var(--text-inverse);
    text-decoration: none;
  }

  .disabled-notice,
  .empty-notice {
    margin: 2.4rem 0 0;
    font-size: 1.4rem;
    color: var(--text-secondary);
  }

  &.compact {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    margin-top: 0;
  }

  &.compact .compact-header {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    padding: 1.2rem 1.2rem 1.2rem 1.6rem;
    border-bottom: 1px solid var(--border-subtle);
  }

  &.compact .compact-title {
    margin: 0;
    display: flex;
    align-items: baseline;
    gap: 0.8rem;
    font-size: 1.8rem;
    font-weight: 700;
    line-height: 2.4rem;
    color: var(--text-primary);
  }

  &.compact .comments-count {
    font-size: 1.4rem;
    font-weight: 400;
    color: var(--text-secondary);
  }

  &.compact .compact-header-actions {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  &.compact .compact-icon-button {
    display: grid;
    place-items: center;
    width: 3.6rem;
    height: 3.6rem;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  &.compact .compact-icon-button:hover {
    background: var(--bg-hover);
  }

  &.compact .compact-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 1.2rem 1.6rem 1.6rem;
  }

  &.compact .compact-footer {
    flex: none;
    border-top: 1px solid var(--border-subtle);
    padding: 1rem 1.6rem;
    background: inherit;
  }

  &.compact .compact-footer .composer.top {
    margin: 0;
  }

  &.compact .compact-footer .composer.top .composer-avatar {
    width: 2.8rem;
    height: 2.8rem;
    font-size: 1.3rem;
  }

  &.compact .compact-footer .composer-prompt {
    margin: 0;
    padding: 0.4rem 0;
  }

  &.compact .list {
    gap: 1.6rem;
  }

  &.compact .comment > .avatar {
    width: 3.2rem;
    height: 3.2rem;
  }

  &.compact .comment > .body {
    margin-left: 1.2rem;
    --thread-x: -2.8rem;
    --thread-elbow-w: 2.3rem;
    --thread-collapsed-w: 1.4rem;
    --thread-elbow-r: 1rem;
    --thread-stem-top: 3.6rem;
    --thread-stem-gap: 2rem;
    --thread-more-h: 1.6rem;
  }

  &.compact .reply-row > .body {
    --thread-x: -2.2rem;
    --thread-elbow-w: 1.7rem;
    --thread-collapsed-w: 1rem;
    --thread-elbow-r: 0.9rem;
    --thread-stem-top: 2.8rem;
    --thread-stem-gap: 2rem;
    --thread-more-h: 1.6rem;
  }

  &.compact .actions {
    gap: 0.2rem;
    flex-wrap: wrap;
  }

  &.compact .action {
    width: 2.8rem;
    height: 2.8rem;
  }

  &.compact .like-count,
  &.compact .dislike-count {
    margin-left: 0;
    margin-right: 0.4rem;
  }

  &.compact .reply {
    height: 2.8rem;
  }

  &.compact .replies:not(.branch-count) {
    height: 3.2rem;
    margin-left: -1rem;
    padding: 0 1rem;
    font-size: 1.3rem;
    color: var(--accent);
  }

  &.compact .reply-row {
    gap: 1rem;
  }

  &.compact :is(.reply-list, .creator-preview).flat {
    margin-left: -3.4rem;
    padding-left: 0;
  }

  &.compact :is(.reply-list, .creator-preview).flat > .reply-rows > .reply-row::before,
  &.compact :is(.reply-list, .creator-preview).flat > .reply-rows > .reply-row::after,
  &.compact .reply-list.flat > .reply-rows > .reply-more::before {
    display: none;
  }

  &.compact .show-more {
    margin-top: 1.6rem;
  }

  &.compact .disabled-notice,
  &.compact .empty-notice {
    margin-top: 0;
  }

  /* on a phone on its side the close button stands beside the tools, which scroll away with the comments */
  @media (max-height: 500px) {
    &.compact {
      position: relative;
    }

    &.compact .compact-header {
      position: absolute;
      top: 0;
      right: 0;
      border: none;
    }

    &.compact .compact-title {
      display: none;
    }

    &.compact .compact-scroll {
      padding-right: 6rem;
    }
  }
`

const MemberBadge = ({ badge }: { badge: CommentNode['memberBadge'] }) =>
  badge ? <img className='member-badge' loading='lazy' src={badge.url} alt={badge.label ?? 'Member'} title={badge.label ?? undefined} /> : null

const CreatorHeart = ({ avatar, tooltip }: { avatar?: string | null, tooltip?: string | null }) => {
  const label = tooltip || 'Loved by creator'
  return (
    <span className='creator-heart' role='img' data-creator-heart='true' title={label} aria-label={label}>
      {avatar
        ? (
          <>
            <img className='heart-avatar' loading='lazy' src={avatar} alt='' />
            <span className='heart-mark' aria-hidden='true'>
              <Heart size={10} filled color='#ff0033' />
            </span>
          </>
        )
        : <Heart size={20} filled color='#ff0033' />}
    </span>
  )
}

const mergeCustomEmojis = (
  primary?: readonly CustomEmoji[] | null,
  extra?: readonly CustomEmoji[] | null,
): readonly CustomEmoji[] => {
  const all = [...(primary ?? []), ...(extra ?? [])]
  if (all.length === 0) return []
  const seen = new Set<string>()
  return all.filter((entry) => {
    if (seen.has(entry.shortcut)) return false
    seen.add(entry.shortcut)
    return true
  })
}

const DraftBox = ({
  className,
  draft,
  placeholder,
  ariaLabel,
  submitLabel,
  cancelDisabled = false,
  sending,
  customEmojis = [],
  avatar,
  avatarName,
  alwaysExpanded = false,
  autoFocus = false,
  active = false,
  onActivate,
  onDraft,
  onCancel,
  onSend,
}: {
  className: string
  draft: string
  placeholder: string
  ariaLabel: string
  submitLabel: string
  cancelDisabled?: boolean
  sending: boolean
  customEmojis?: readonly CustomEmoji[]
  avatar?: string | null
  avatarName?: string | null
  alwaysExpanded?: boolean
  autoFocus?: boolean
  active?: boolean
  onActivate?: () => void
  onDraft: (value: string) => void
  onCancel: () => void
  onSend: () => void
}) => {
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const expanded = alwaysExpanded || active || draft.length > 0

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus()
  }, [autoFocus])

  useLayoutEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.style.height = 'auto'
    input.style.height = `${input.scrollHeight}px`
  }, [draft, expanded])

  const onPickEmoji = (emoji: string) => {
    onActivate?.()
    const input = inputRef.current
    const start = input?.selectionStart ?? draft.length
    const end = input?.selectionEnd ?? draft.length
    const next = insertAtCursor(draft, start, end, emoji)
    onDraft(next.value)
    requestAnimationFrame(() => {
      const current = inputRef.current
      if (!current) return
      current.focus()
      current.setSelectionRange(next.cursor, next.cursor)
    })
  }

  const fallback = (avatarName?.trim().slice(0, 1) || 'Y').toUpperCase()

  return (
    <div className={expanded ? `${className} active` : className}>
      <span className={avatar ? 'avatar composer-avatar' : 'avatar composer-avatar fallback'} aria-hidden='true'>
        {avatar ? <img loading='lazy' src={avatar} alt='' /> : fallback}
      </span>
      <div className='composer-main'>
        <div className='composer-field'>
          <textarea
            ref={inputRef}
            rows={1}
            className='composer-input'
            value={draft}
            placeholder={placeholder}
            aria-label={ariaLabel}
            onFocus={() => onActivate?.()}
            onClick={() => onActivate?.()}
            onKeyDown={(event: KeyboardEvent) => {
              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && draft.trim().length > 0 && !sending) {
                event.preventDefault()
                onSend()
              }
            }}
            onInput={(event: TargetedEvent<HTMLTextAreaElement>) => {
              onActivate?.()
              onDraft(event.currentTarget.value)
            }}
          />
        </div>
        {expanded
          ? (
            <div className='composer-actions'>
              <EmojiButton customEmojis={customEmojis} includeYoutubeEmojis onPick={onPickEmoji} disabled={sending} />
              <div className='composer-buttons'>
                <button type='button' className='composer-cancel' onClick={onCancel} disabled={cancelDisabled}>
                  Cancel
                </button>
                <button
                  type='button'
                  className='composer-send'
                  disabled={draft.trim().length === 0 || sending}
                  onClick={onSend}
                >
                  {submitLabel}
                </button>
              </div>
            </div>
          )
          : undefined}
      </div>
    </div>
  )
}

/** The top-level comment box. Signed-out readers get a prompt, not a dead form. */
const Composer = ({
  videoId,
  post,
  customEmojis = [],
}: {
  videoId?: string
  post?: { id: string, channelId: string }
  customEmojis?: readonly CustomEmoji[]
}) => {
  const { ready, signedIn, avatar, name, handle } = useSession()
  const [, postComment] = useMutation(POST_COMMENT)
  const [, commentOnPost] = useMutation(COMMENT_ON_POST)
  const [draft, setDraft] = useState('')
  const [active, setActive] = useState(false)
  const [sending, setSending] = useState(false)

  if (ready && !signedIn) {
    return (
      <button type='button' className='composer-prompt' onClick={signIn}>
        Sign in to comment
      </button>
    )
  }
  if (!videoId && !post) return null

  const send = () => {
    const body = draft.trim()
    if (body.length === 0 || sending) return
    setSending(true)
    const request = post
      ? commentOnPost({ postId: post.id, channelId: post.channelId, text: body })
      : postComment({ videoId: videoId!, text: body })
    void request.then((result) => {
      setSending(false)
      if (result.error) {
        showToast(lineFor(result.error))
        return
      }
      setDraft('')
      setActive(false)
      // no optimistic row: a fabricated id would poison the normalized cache
      showToast('Comment posted')
    })
  }

  return (
    <DraftBox
      className='composer top'
      draft={draft}
      placeholder='Add a comment…'
      ariaLabel='Add a comment'
      submitLabel='Comment'
      cancelDisabled={sending}
      sending={sending}
      customEmojis={customEmojis}
      avatar={avatar}
      avatarName={name ?? handle}
      active={active}
      onActivate={() => setActive(true)}
      onDraft={setDraft}
      onCancel={() => {
        setDraft('')
        setActive(false)
      }}
      onSend={send}
    />
  )
}

type CommentTranslationConfig = {
  autoTranslate: boolean
  targetLanguage: string
  preferredLanguages: readonly string[]
  languageName: string
}

const InternationalFlagIcon = () => (
  <svg width='14' height='14' viewBox='0 0 24 24' fill='none' aria-hidden='true'>
    <path d='M5 3v18' stroke='currentColor' strokeWidth='2' strokeLinecap='round' />
    <path d='M5 4h11l-1.5 4L16 12H5V4Z' stroke='currentColor' strokeWidth='1.8' strokeLinejoin='round' fill='currentColor' fillOpacity='0.2' />
  </svg>
)

const CommentText = (
  { runs, text, videoId }: { runs: CommentNode['runs'], text: string, videoId?: string },
) => (
  <ReadMore className='comment-text' text={text}>
    {runs.length > 0
      ? <RichText className='text' runs={runs} videoId={videoId} />
      : <span className='text'>{text}</span>}
  </ReadMore>
)

const TranslatableCommentBody = ({
  runs,
  text,
  videoId,
  translation,
}: {
  runs: CommentNode['runs']
  text: string
  videoId?: string
  translation: CommentTranslationConfig
}) => {
  const client = useClient()
  const containerRef = useRef<HTMLDivElement>(null)
  const [mode, setMode] = useState<'idle' | 'loading' | 'translated'>('idle')
  const [translatedText, setTranslatedText] = useState<string | undefined>(undefined)
  const [optedOut, setOptedOut] = useState(false)
  const [autoAttempted, setAutoAttempted] = useState(false)
  const activeTargetRef = useRef({ text, targetLanguage: translation.targetLanguage })
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    activeTargetRef.current = { text, targetLanguage: translation.targetLanguage }
    setMode('idle')
    setTranslatedText(undefined)
    setOptedOut(false)
    setAutoAttempted(false)
  }, [text, translation.targetLanguage])

  const eligible = shouldOfferCommentTranslation(text, translation.targetLanguage, translation.preferredLanguages)

  const runTranslate = async (isAuto: boolean) => {
    if (mode === 'loading') return
    const reqText = text
    const reqLang = translation.targetLanguage
    setMode('loading')
    if (!isAuto) setOptedOut(false)
    try {
      const translated = await translateCommentCached(reqText, reqLang, async (bodyText, lang) => {
        const result = await client.query(
          TRANSLATE_COMMENT_QUERY,
          { text: bodyText, targetLanguage: lang },
          { requestPolicy: 'network-only' },
        ).toPromise()
        if (result.error) throw result.error
        const content = result.data?.translateComment
        if (!content) throw new Error('Unable to translate comment.')
        return content
      })
      if (
        !mountedRef.current
        || activeTargetRef.current.text !== reqText
        || activeTargetRef.current.targetLanguage !== reqLang
      ) {
        return
      }
      setTranslatedText(translated)
      setMode('translated')
    } catch {
      if (
        !mountedRef.current
        || activeTargetRef.current.text !== reqText
        || activeTargetRef.current.targetLanguage !== reqLang
      ) {
        return
      }
      setMode('idle')
      if (isAuto) {
        setAutoAttempted(true)
      } else {
        showToast('Unable to translate comment.')
      }
    }
  }

  useEffect(() => {
    if (!translation.autoTranslate || !eligible || mode !== 'idle' || optedOut || autoAttempted) return
    const element = containerRef.current
    if (!element) return
    if (typeof IntersectionObserver === 'undefined') {
      void runTranslate(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some(entry => entry.isIntersecting)) return
        observer.disconnect()
        void runTranslate(true)
      },
      { rootMargin: '120px 0px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [translation.autoTranslate, translation.targetLanguage, eligible, mode, optedOut, autoAttempted, text])

  const showControl = eligible || mode === 'loading' || mode === 'translated'

  return (
    <div ref={containerRef}>
      {mode === 'translated' && translatedText
        ? (
          <ReadMore className='comment-text' text={translatedText}>
            <span className='text' data-comment-translated='true'>{translatedText}</span>
          </ReadMore>
        )
        : <CommentText runs={runs} text={text} videoId={videoId} />}
      {showControl
        ? (
          <div className='translate-row'>
            <button
              type='button'
              className='translate-toggle'
              data-comment-translate={mode}
              disabled={mode === 'loading'}
              onClick={() => {
                if (mode === 'translated') {
                  setOptedOut(true)
                  setMode('idle')
                  return
                }
                if (mode === 'idle') {
                  if (translatedText !== undefined) {
                    setOptedOut(false)
                    setMode('translated')
                    return
                  }
                  void runTranslate(false)
                }
              }}
            >
              {mode === 'translated'
                ? 'See original'
                : mode === 'loading'
                  ? 'Translating…'
                  : `Translate to ${translation.languageName}`}
            </button>
            {mode === 'translated'
              ? (
                <>
                  <span className='translate-flag' data-comment-translated-flag='true' title={`Translated to ${translation.languageName}`} aria-hidden='true'>
                    <InternationalFlagIcon />
                  </span>
                  <span className='translate-credit'>(Translated by Google)</span>
                </>
              )
              : undefined}
          </div>
        )
        : undefined}
    </div>
  )
}

/**
 * The like, dislike and reply controls for one comment.
 *
 * Signed out, each one leads to sign-in. Signed in, they act through the
 * comment's `actionsToken`, the per-comment endpoints its read carried, and are
 * disabled on a comment whose read carried none.
 */
const CommentActions = ({ comment, customEmojis = [], children }: {
  comment: CommentNode, customEmojis?: readonly CustomEmoji[], children?: ComponentChildren
}) => {
  const { ready, signedIn, avatar, name, handle } = useSession()
  const dislikeCount = useSetting('showDislikes') ? reactionCount(comment.dislikeCount) : undefined
  const [, rateComment] = useMutation(RATE_COMMENT)
  const [, replyToComment] = useMutation(REPLY_TO_COMMENT)
  const [replying, setReplying] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)

  const token = comment.actionsToken
  const rate = (status: 'LIKE' | 'DISLIKE') => {
    if (ready && !signedIn) {
      askToSignIn(status === 'LIKE' ? 'Liking' : 'Disliking')
      return
    }
    if (!token) return
    const next = (status === 'LIKE' && comment.isLiked) || (status === 'DISLIKE' && comment.isDisliked)
      ? 'INDIFFERENT'
      : status
    void rateComment({ actionsToken: token, status: next }).then((result) => {
      if (result.error) showToast(lineFor(result.error))
    })
  }

  const reply = () => {
    if (ready && !signedIn) {
      askToSignIn('Replying')
      return
    }
    if (token) setReplying(value => !value)
  }

  const sendReply = () => {
    const body = draft.trim()
    if (!token || body.length === 0 || sending) return
    setSending(true)
    void replyToComment({ actionsToken: token, text: body }).then((result) => {
      setSending(false)
      if (result.error) {
        showToast(lineFor(result.error))
        return
      }
      setDraft('')
      setReplying(false)
      showToast('Reply posted')
    })
  }

  return (
    <>
      <div className='actions'>
        <button
          type='button'
          className='action'
          aria-label='Like'
          aria-pressed={comment.isLiked === true}
          disabled={!token && signedIn}
          onClick={() => rate('LIKE')}
        >
          <Like size={20} filled={comment.isLiked === true} />
        </button>
        {comment.likeCountText ? <span className='like-count'>{comment.likeCountText}</span> : undefined}
        <button
          type='button'
          className='action'
          aria-label='Dislike'
          aria-description={dislikeCount === undefined ? undefined : dislikeCount === 1 ? '1 dislike' : `${dislikeCount} dislikes`}
          aria-pressed={comment.isDisliked === true}
          disabled={!token && signedIn}
          onClick={() => rate('DISLIKE')}
        >
          <Dislike size={20} filled={comment.isDisliked === true} />
        </button>
        {dislikeCount !== undefined ? <span className='dislike-count'>{formatCompact(dislikeCount)}</span> : undefined}
        {comment.isHearted ? <CreatorHeart avatar={comment.heartAvatar} tooltip={comment.heartTooltip} /> : undefined}
        <button type='button' className='reply' disabled={!token && signedIn} onClick={reply}>Reply</button>
        {children}
      </div>
      {replying
        ? (
          <DraftBox
            className='composer'
            draft={draft}
            placeholder='Add a reply…'
            ariaLabel='Add a reply'
            submitLabel='Reply'
            cancelDisabled={sending}
            sending={sending}
            customEmojis={customEmojis}
            avatar={avatar}
            avatarName={name ?? handle}
            alwaysExpanded
            autoFocus
            onDraft={setDraft}
            onCancel={() => { setReplying(false); setDraft('') }}
            onSend={sendReply}
          />
        )
        : undefined}
    </>
  )
}

const REPLIES_QUERY = gql(`
  query CommentReplies($cursor: String!) {
    commentReplies(cursor: $cursor) {
      items {
        ...CommentCore
        replies {
          ...CommentCore
          replies {
            ...CommentCore
            replies {
              ...CommentCore
            }
          }
        }
      }
      cursor
    }
  }
`)

const AuthorAvatarButton = (
  { profileKey, author, activeProfileKey, onOpenProfile }: {
    profileKey: string
    author?: CommentProfileAuthor | null
    activeProfileKey: string | null
    onOpenProfile: (key: string, author: CommentProfileAuthor, anchor: HTMLElement) => void
  },
) => author
  ? (
    <button
      type='button'
      className={author.avatar ? 'avatar avatar-btn' : 'avatar avatar-btn fallback'}
      aria-label={`View ${author.name} profile`}
      aria-haspopup='dialog'
      aria-expanded={activeProfileKey === profileKey}
      onClick={(event: TargetedEvent<HTMLButtonElement>) => onOpenProfile(profileKey, author, event.currentTarget)}
    >
      {author.avatar
        ? <img loading='lazy' src={author.avatar} alt='' />
        : author.name.slice(0, 1).toUpperCase()}
    </button>
  )
  : <span className='avatar fallback'>?</span>

const ReplyRow = (
  { reply, videoId, customEmojis, activeProfileKey, onOpenProfile, depth, compact, translation, preview = false }: {
    reply: CommentNode
    videoId?: string
    customEmojis?: readonly CustomEmoji[]
    activeProfileKey: string | null
    onOpenProfile: (key: string, author: CommentProfileAuthor, anchor: HTMLElement) => void
    depth: number
    compact: boolean
    translation: CommentTranslationConfig
    preview?: boolean
  },
) => {
  const replyAuthor = reply.author
  const inlineReplies = reply.replies ?? []
  const hasNestedReplies = inlineReplies.length > 0 || Boolean(reply.repliesCursor)
  return (
    <div className={hasNestedReplies ? 'reply-row has-replies' : 'reply-row'} data-creator-reply-preview={preview ? reply.id : undefined}>
      <AuthorAvatarButton
        profileKey={reply.id}
        author={replyAuthor}
        activeProfileKey={activeProfileKey}
        onOpenProfile={onOpenProfile}
      />
      <div className='body'>
        <CommentBranch
          comment={reply}
          defaultOpen={!preview && inlineReplies.length > 0}
          allowPreview={!preview}
          videoId={videoId}
          customEmojis={customEmojis}
          activeProfileKey={activeProfileKey}
          onOpenProfile={onOpenProfile}
          depth={depth + 1}
          compact={compact}
          translation={translation}
        >
          <div className='byline'>
            {replyAuthor
              ? (
                <CreatorLink channel={replyAuthor} className={reply.isCreator ? 'name creator' : 'name'}>
                  <span className='name-text'>{replyAuthor.name}</span>
                  <VerifiedBadge channel={replyAuthor} size={12} />
                </CreatorLink>
              )
              : undefined}
            <MemberBadge badge={reply.memberBadge} />
            {reply.publishedText ? <span className='age'>{reply.publishedText}</span> : undefined}
          </div>
          <TranslatableCommentBody
            runs={reply.runs}
            text={reply.text}
            videoId={videoId}
            translation={preview ? { ...translation, autoTranslate: false } : translation}
          />
        </CommentBranch>
      </div>
    </div>
  )
}

type CommentBranchProps = {
  comment: CommentNode
  children: ComponentChildren
  defaultOpen: boolean
  allowPreview?: boolean
  videoId?: string
  customEmojis?: readonly CustomEmoji[]
  activeProfileKey: string | null
  onOpenProfile: (key: string, author: CommentProfileAuthor, anchor: HTMLElement) => void
  depth?: number
  compact: boolean
  translation: CommentTranslationConfig
}

const threadLabel = (total: number) => total ? `Comments, ${replyLabel(total)}` : 'Comments'

const ThreadLabel = ({ total, open }: { total: number, open: boolean }) => (
  <>
    <RepliesIcon size={16} filled={open} />
    Comments{total ? ' ' + formatCompact(total) : ''}
    {open ? <ExpandLess size={16} /> : <ExpandMore size={16} />}
  </>
)

const CommentBranch = (props: CommentBranchProps) => {
  const { comment, children, customEmojis, videoId, defaultOpen } = props
  if (comment.replies?.length || comment.repliesCursor) {
    return <ReplyThread key={JSON.stringify([videoId, comment.id, comment.repliesCursor, defaultOpen])} {...props} />
  }
  return (
    <div className='comment-lead'>
      {children}
      <CommentActions comment={comment} customEmojis={customEmojis}>
        {comment.replyCount && comment.replyCount > 0 ? <span className='age'>{replyLabel(comment.replyCount)}</span> : undefined}
      </CommentActions>
    </div>
  )
}

const ReplyThread = (
  { comment, children, defaultOpen, allowPreview = true, videoId, customEmojis, activeProfileKey, onOpenProfile, depth = 1, compact, translation }: CommentBranchProps,
) => {
  const { replies: initialReplies, repliesCursor: cursor, replyCount: count } = comment
  const branchId = useId()
  const hasInitial = Boolean(initialReplies && initialReplies.length > 0)
  const [open, setOpen] = useState(defaultOpen)
  const [fetchingMore, setFetchingMore] = useState(!hasInitial)
  const [loaded, setLoaded] = useState<RepliesPage[]>([])
  const toggleRef = useRef<HTMLButtonElement>(null)
  const activeCursor = loaded[loaded.length - 1]?.cursor ?? cursor
  const [{ data, error, fetching, operation }, reexecute] = useQuery({
    query: REPLIES_QUERY,
    variables: { cursor: activeCursor ?? '' },
    pause: !open || !fetchingMore || !activeCursor,
  })
  const page = operation?.variables.cursor === activeCursor ? data?.commentReplies : undefined
  const seeded: RepliesPage[] = hasInitial
    ? [{ items: initialReplies as RepliesPage['items'], cursor: null }]
    : []
  const { items, cursor: next } = useInfiniteFeed({
    pages: [...seeded, ...loaded, ...(page ? [page] : [])],
    key: reply => reply.id,
  })
  const total = Math.max(count ?? 0, items.length)
  const preview = !open && allowPreview ? firstCreatorReply(items) : undefined
  const visibleItems = open ? items : preview ? [preview] : []
  // Cap visual indentation at depth 2 in narrow Shorts panels so deeper nested replies keep full width.
  const flat = Boolean(compact && depth >= 3)
  const showMore = open && !fetching && !error && (hasInitial && !fetchingMore
    ? Boolean(cursor)
    : Boolean(next && next !== cursor && !loaded.some(entry => entry.cursor === next)))
  const focusToggleRef = useRef(false)
  useLayoutEffect(() => {
    if (!open && focusToggleRef.current) {
      focusToggleRef.current = false
      toggleRef.current?.focus()
    }
  }, [open])
  const onShowMore = () => {
    if (!fetchingMore) {
      setFetchingMore(true)
      return
    }
    if (page && loaded[loaded.length - 1] !== page) {
      setLoaded([...loaded, page])
    }
  }
  const collapse = () => {
    focusToggleRef.current = true
    setOpen(false)
  }

  return (
    <>
      <div className='comment-lead'>
        {children}
        <CommentActions comment={comment} customEmojis={customEmojis}>
          <button
            ref={toggleRef}
            type='button'
            className='replies branch-count'
            aria-label={threadLabel(total)}
            aria-controls={branchId}
            aria-expanded={open}
            onClick={() => setOpen(value => !value)}
            onKeyDown={(event: KeyboardEvent) => { if (event.key === ' ') event.stopPropagation() }}
          >
            <ThreadLabel total={total} open={open} />
          </button>
        </CommentActions>
      </div>
      <div id={branchId} className={visibleItems.length > 0 && !flat ? 'replies-block expanded' : 'replies-block'} hidden={!open && !preview}>
        {open || preview
          ? (
            <div className={`${preview ? 'creator-preview' : 'reply-list'}${flat ? ' flat' : ''}`} data-depth={depth}>
              {visibleItems.length > 0
                ? (
                  <div className='reply-rows'>
                    {open && !flat
                      ? (
                        <button
                          type='button'
                          className='thread-line'
                          aria-label='Collapse replies'
                          aria-controls={branchId}
                          title='Collapse replies'
                          onClick={collapse}
                          onKeyDown={(event: KeyboardEvent) => { if (event.key === ' ') event.stopPropagation() }}
                        >
                          <span className='collapse-mark'><ExpandLess size={16} /><ExpandLess size={16} /></span>
                        </button>
                      )
                      : undefined}
                    {visibleItems.map(reply => (
                      <ReplyRow
                        key={reply.id}
                        reply={reply}
                        preview={Boolean(preview)}
                        videoId={videoId}
                        customEmojis={customEmojis}
                        activeProfileKey={activeProfileKey}
                        onOpenProfile={onOpenProfile}
                        depth={depth}
                        compact={compact}
                        translation={translation}
                      />
                    ))}
                    {showMore
                      ? (
                        <div className='reply-more'>
                          <button type='button' className='replies' onClick={onShowMore}>
                            Show more replies
                            <ExpandMore size={18} />
                          </button>
                        </div>
                      )
                      : undefined}
                  </div>
                )
                : undefined}
              {open && fetching ? <div className='age'>Loading replies…</div> : undefined}
              {open && error && !fetching ? <DataFailure error={error} reexecute={reexecute} /> : undefined}
              {open && page && !fetching && !error && !showMore && !items.length
                ? <span className='age' role='status'>No replies available</span>
                : undefined}
              {items.length === 0 && showMore
                ? (
                  <button type='button' className='replies' onClick={onShowMore}>
                    Show more replies
                    <ExpandMore size={18} />
                  </button>
                )
                : undefined}
            </div>
          )
          : undefined}
      </div>
    </>
  )
}

const RYD_SORTS: { value: RydCommentSort, label: string }[] = [
  { value: 'top', label: 'Top comments' },
  { value: 'new', label: 'Newest first' },
]

const RydTotals = ({ comment, size }: { comment: RydComment, size: number }) =>
  comment.likes !== undefined || comment.dislikes !== undefined
    ? (
      <div className='actions'>
        {comment.likes !== undefined ? <span className='age' data-ryd-likes=''><Like size={size} /> {formatCompact(comment.likes)}</span> : undefined}
        {comment.dislikes !== undefined ? <span className='age' data-ryd-dislikes=''><Dislike size={size} /> {formatCompact(comment.dislikes)}</span> : undefined}
      </div>
    )
    : null

const RydReplies = ({ rootId, count }: { rootId: string, count: number }) => {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<RydComment[]>([])
  const [cursor, setCursor] = useState<string | undefined>(undefined)
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(false)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const focusToggleRef = useRef(false)

  useLayoutEffect(() => {
    if (!open && focusToggleRef.current) {
      focusToggleRef.current = false
      toggleRef.current?.focus()
    }
  }, [open])

  const load = async (nextCursor?: string) => {
    setLoading(true)
    const page = await fetchRydReplies(rootId, nextCursor)
    setLoading(false)
    setLoaded(true)
    if (!page) return
    setItems(current => {
      const seen = new Set(current.map(item => item.id))
      return [...current, ...page.items.filter(item => !seen.has(item.id))]
    })
    setCursor(page.nextCursor)
  }

  const toggle = () => {
    const next = !open
    setOpen(next)
    if (next && !loaded && !loading) void load()
  }

  const collapse = () => {
    focusToggleRef.current = true
    setOpen(false)
  }

  const hideToggle = open && items.length > 0

  return (
    <div className={hideToggle ? 'replies-block expanded' : 'replies-block'}>
      {!hideToggle
        ? (
          <button ref={toggleRef} type='button' className='replies branch-count' aria-label={threadLabel(count)}
            aria-expanded={open} onClick={toggle}>
            <ThreadLabel total={count} open={open} />
          </button>
        )
        : undefined}
      {open
        ? (
          <div className='reply-list'>
            {items.length > 0
              ? (
                <div className='reply-rows'>
                  <button
                    type='button'
                    className='thread-line'
                    aria-label='Collapse replies'
                    title='Collapse replies'
                    onClick={collapse}
                  />
                  {items.map(reply => (
                    <div className='reply-row' key={reply.id}>
                      <span className='avatar fallback' aria-hidden='true'>{reply.authorName.slice(0, 1).toUpperCase()}</span>
                      <div className='body'>
                        <div className='byline'>
                          <span className='name'><span className='name-text'>{reply.authorName}</span></span>
                          {reply.createdAt ? <span className='age'>{formatAgo(reply.createdAt)}{reply.edited ? ' (edited)' : ''}</span> : undefined}
                        </div>
                        <div className='comment-text'>
                          <ReadMore>{reply.text}</ReadMore>
                        </div>
                        <RydTotals comment={reply} size={14} />
                      </div>
                    </div>
                  ))}
                  {cursor && !loading
                    ? (
                      <div className='reply-more'>
                        <button type='button' className='replies' onClick={() => void load(cursor)}>
                          Show more replies
                          <ExpandMore size={18} />
                        </button>
                      </div>
                    )
                    : undefined}
                </div>
              )
              : undefined}
            {loading ? <div className='age'>Loading replies…</div> : undefined}
            {items.length === 0 && cursor && !loading
              ? (
                <button type='button' className='replies' onClick={() => void load(cursor)}>
                  Show more replies
                  <ExpandMore size={18} />
                </button>
              )
              : undefined}
          </div>
        )
        : undefined}
    </div>
  )
}

const useScrollActivated = (scrollRoot: Element | null, compact: boolean) => {
  const [scrolled, setScrolled] = useState(() => !compact && typeof window !== 'undefined' && window.scrollY > 0)
  useEffect(() => {
    if (scrolled) return
    const target: EventTarget | null = compact ? scrollRoot : typeof window !== 'undefined' ? window : null
    if (!target) return
    const activate = () => setScrolled(true)
    const onScroll = () => {
      const offset = compact ? (scrollRoot?.scrollTop ?? 0) : window.scrollY
      if (offset > 0) activate()
    }
    const onWheel = (event: Event) => {
      if ((event as WheelEvent).deltaY > 0) activate()
    }
    target.addEventListener('scroll', onScroll, { passive: true })
    target.addEventListener('wheel', onWheel, { passive: true })
    return () => {
      target.removeEventListener('scroll', onScroll)
      target.removeEventListener('wheel', onWheel)
    }
  }, [scrolled, compact, scrollRoot])
  return scrolled
}

const RydComments = ({
  videoId,
  compact = false,
  onEndReached,
  scrollRoot,
}: {
  videoId: string
  compact?: boolean
  onEndReached?: (ended: boolean) => void
  scrollRoot?: Element | null
}) => {
  const scrollActivated = useScrollActivated(scrollRoot ?? null, compact)
  const [enabled, setEnabled] = useState(() => getSettings().showDislikes)
  const [sort, setSort] = useState<RydCommentSort>('top')
  const [items, setItems] = useState<RydComment[]>([])
  const [cursor, setCursor] = useState<string | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [moreFailed, setMoreFailed] = useState(false)

  useEffect(() => subscribeSettings(settings => setEnabled(settings.showDislikes)), [])

  useEffect(() => {
    if (!enabled) {
      setItems([])
      setCursor(undefined)
      setMoreFailed(false)
      return
    }
    const controller = new AbortController()
    setLoading(true)
    setItems([])
    setCursor(undefined)
    setMoreFailed(false)
    void fetchRydComments(videoId, sort, undefined, controller.signal).then((page) => {
      if (controller.signal.aborted) return
      setLoading(false)
      if (!page) return
      setItems(page.items)
      setCursor(page.nextCursor)
    })
    return () => controller.abort()
  }, [videoId, sort, enabled])

  useEffect(() => {
    onEndReached?.(!enabled || (!loading && !cursor && !moreFailed))
  }, [enabled, loading, cursor, moreFailed, onEndReached])

  useEffect(() => () => {
    onEndReached?.(false)
  }, [onEndReached])

  const onMore = () => {
    if (!cursor || loading) return
    setLoading(true)
    setMoreFailed(false)
    void fetchRydComments(videoId, sort, cursor).then((page) => {
      setLoading(false)
      if (!page) {
        setMoreFailed(true)
        return
      }
      setItems(current => {
        const seen = new Set(current.map(item => item.id))
        return [...current, ...page.items.filter(item => !seen.has(item.id))]
      })
      setCursor(page.nextCursor)
    })
  }

  const notice = <p className='disabled-notice'>Comments are turned off.</p>
  if (!enabled || (!loading && items.length === 0) || (loading && items.length === 0)) {
    return compact ? notice : <section css={style}>{notice}</section>
  }

  const content = (
    <>
      <p className='disabled-notice'>Comments are turned off on YouTube. Showing Return YouTube Dislike comments.</p>
      <div className='heading-row'>
        <h2 className='heading'>Return YouTube Dislike comments</h2>
        <Menu
          align={compact ? 'end' : 'start'}
          trigger={
            <button type='button' className='sort'>
              <Sort size={24} />
              <span className='sort-label'>Sort by</span>
            </button>
          }
        >
          {RYD_SORTS.map(option => (
            <MenuItem
              key={option.value}
              label={option.label}
              checked={option.value === sort}
              onSelect={() => setSort(option.value)}
            />
          ))}
        </Menu>
      </div>
      <div className='list'>
        {items.map(comment => (
          <div className={comment.replyCount > 0 ? 'comment has-replies' : 'comment'} key={comment.id}>
            <span className='avatar fallback' aria-hidden='true'>{comment.authorName.slice(0, 1).toUpperCase()}</span>
            <div className='body'>
              <div className='comment-lead'>
                <div className='byline'>
                  <span className='author'><span className='name-text'>{comment.authorName}</span></span>
                  {comment.createdAt ? <span className='age'>{formatAgo(comment.createdAt)}{comment.edited ? ' (edited)' : ''}</span> : undefined}
                </div>
                <div className='comment-text'>
                  <ReadMore>{comment.text}</ReadMore>
                </div>
                <RydTotals comment={comment} size={16} />
              </div>
              {comment.replyCount > 0 ? <RydReplies rootId={comment.id} count={comment.replyCount} /> : undefined}
            </div>
          </div>
        ))}
      </div>
      {moreFailed
        ? (
          <button type='button' className='show-more' disabled={loading} onClick={onMore}>
            Retry
          </button>
        )
        : (
          <>
            {loading && items.length > 0 ? <p className='empty-notice' role='status'>Loading more comments…</p> : undefined}
            <FeedSentinel
              onVisible={onMore}
              disabled={!scrollActivated || loading || !cursor || moreFailed}
              root={scrollRoot}
              rootMargin={compact ? '400px 0px' : '1200px 0px'}
            />
          </>
        )}
    </>
  )
  return compact ? content : <section css={style} data-ryd-comments='true'>{content}</section>
}

/** A video's comments, or with `post` instead, a channel post's. `variant='compact'` renders a unified Shorts drawer layout with pinned footer composer. */
type CommentsProps = {
  videoId?: string
  post?: { id: string, channelId: string }
  commentCountText?: string | null
  extraCustomEmojis?: readonly CustomEmoji[]
  variant?: 'default' | 'compact'
  onClose?: () => void
  onEndReached?: (ended: boolean) => void
  listRef?: (list: HTMLDivElement | null) => void
  place?: (content: ComponentChildren) => VNode
}

/** Reset search pages, filter selection and open profiles when a reused panel moves to another discussion. */
export const Comments = (props: CommentsProps) => (
  <Discussion key={props.post ? `post:${props.post.channelId}:${props.post.id}` : props.videoId} {...props} />
)

const Discussion = ({ videoId, post, commentCountText, extraCustomEmojis, variant = 'default', onClose, onEndReached, listRef, place }: CommentsProps) => {
  const compact = variant === 'compact'
  const [compactScroll, setCompactScroll] = useState<HTMLDivElement | null>(null)
  const scrollActivated = useScrollActivated(compactScroll, compact)
  const panelId = useId()
  const [view, setView] = useState(() => getSettings().defaultCommentView)
  const [topic, chooseTopic] = useState<string>()
  const sort: CommentSort = view === 'newest' ? 'NEWEST' : 'TOP'
  const [translatePrefs, setTranslatePrefs] = useState(() => {
    const { autoTranslateComments, commentTranslateLanguage } = getSettings()
    return { autoTranslateComments, commentTranslateLanguage }
  })
  useEffect(() => subscribeSettings((settings) => {
    setTranslatePrefs((prev) =>
      prev.autoTranslateComments === settings.autoTranslateComments
      && prev.commentTranslateLanguage === settings.commentTranslateLanguage
        ? prev
        : {
            autoTranslateComments: settings.autoTranslateComments,
            commentTranslateLanguage: settings.commentTranslateLanguage,
          },
    )
  }), [])
  const preferredLanguages = resolvePreferredCommentLanguages(translatePrefs.commentTranslateLanguage)
  const targetLanguage = preferredLanguages[0] ?? 'en'
  // pages carry the sort they came from: without it the accumulator dedupes a reorder into a drop
  const [loaded, setLoaded] = useState<{ sort: CommentSort, pages: CommentPage[] }>({ sort, pages: [] })
  const [activeProfile, setActiveProfile] = useState<{ key: string, author: CommentProfileAuthor, anchor: HTMLElement } | null>(null)
  const toggleProfile = (key: string, author: CommentProfileAuthor, anchor: HTMLElement) => {
    setActiveProfile(current => current?.key === key && current.anchor === anchor ? null : { key, author, anchor })
  }
  const loadedPages = loaded.sort === sort ? loaded.pages : []
  const cursor = loadedPages[loadedPages.length - 1]?.cursor ?? null
  const [videoComments, reexecuteVideoComments] = useQuery({
    query: COMMENTS_QUERY,
    variables: { videoId: videoId ?? '', sort, cursor },
    pause: post !== undefined,
  })
  const [postComments, reexecutePostComments] = useQuery({
    query: POST_COMMENTS_QUERY,
    variables: { postId: post?.id ?? '', channelId: post?.channelId ?? '', sort, cursor },
    pause: post === undefined,
  })
  const answer = post ? postComments : videoComments
  const { error, fetching, operation } = answer
  const reexecute = post ? reexecutePostComments : reexecuteVideoComments
  // The client keeps its previous result while retrieving another sort or continuation.
  const current = operation?.variables.sort === sort && (operation.variables.cursor ?? null) === cursor
  const page = current ? post ? postComments.data?.postComments : videoComments.data?.comments : undefined
  const allPages = page ? [...loadedPages, page] : loadedPages
  const { items: roots } = useInfiniteFeed({
    pages: allPages,
    key: comment => comment.id
  })
  // the first page carries the full count ('2,461,151 Comments'); later pages carry none, and the watch read only the rounded '2.4M'
  const firstPage = loadedPages[0] ?? page
  const count = firstPage?.countText ?? commentCountText
  const compactCount = count ? count.replace(/\s*comments?$/i, '').trim() : undefined
  const customEmojis = mergeCustomEmojis(firstPage?.customEmojis, extraCustomEmojis)
  const heading = count ? /comment/i.test(count) ? count : `${count} Comments` : 'Comments'
  const onMore = () => {
    if (!page?.cursor || fetching) return
    setLoaded({ sort, pages: loadedPages[loadedPages.length - 1] === page ? loadedPages : [...loadedPages, page] })
  }
  const initialError = Boolean(error && roots.length === 0 && !fetching)
  const isDisabled = Boolean(page?.disabled && roots.length === 0)
  const isEmpty = !fetching && !error && roots.length === 0 && !page?.cursor && !page?.disabled
  const usesRyd = isDisabled && Boolean(videoId && !post)
  const search = useCommentSearch({ videoId, post, sort }, roots, page ? page.cursor : cursor, Boolean(firstPage && !isDisabled))
  const rows = search.query ? search.results?.items ?? [] : roots
  const { items, topics } = discussionView(rows, view, videoId, topic, Boolean(search.query))
  const stalled = !search.query
    && (view === 'timed' || view === 'topics')
    && allPages.length >= EMPTY_PAGES_LIMIT
    && allPages.slice(-EMPTY_PAGES_LIMIT).every(part => discussionView(part.items, view, videoId, topic, false).items.length === 0)
  const commentsEnded = !search.query
    && !fetching
    && !error
    && !initialError
    && !stalled
    && (isDisabled || isEmpty || Boolean(page && !page.cursor))
  useEffect(() => {
    if (usesRyd) return
    onEndReached?.(commentsEnded)
  }, [usesRyd, commentsEnded, onEndReached])
  useEffect(() => () => {
    onEndReached?.(false)
  }, [onEndReached])
  const translation: CommentTranslationConfig = {
    autoTranslate: translatePrefs.autoTranslateComments && !search.query,
    targetLanguage,
    preferredLanguages,
    languageName: formatCommentLanguageName(targetLanguage),
  }
  const tools = (
    <CommentTools
      panelId={panelId}
      view={view}
      select={setView}
      search={search}
      count={roots.length}
      topics={topics}
      topic={topic}
      chooseTopic={chooseTopic}
    />
  )

  const commentList = (
    <div id={panelId} role='tabpanel' aria-labelledby={`${panelId}-${view}`} className='list' ref={listRef}>
      {!items.length && !fetching && !error && !isEmpty && search.results?.phase !== 'running'
        ? (
          <p className='empty-notice'>
            {view === 'timed'
              ? 'No linked timestamps in the loaded comments.'
              : view === 'topics'
                ? 'No hashtags in the loaded comments.'
                : 'No matches in the comments and replies checked.'}
          </p>
        )
        : undefined}
      {items.map(comment => {
        const author = comment.author
        const inlineReplies = comment.replies ?? []
        const hasReplies = Boolean(comment.repliesCursor || inlineReplies.length > 0 || comment.replyCount)
        return (
          <div className={hasReplies ? 'comment has-replies' : 'comment'} data-comment-id={comment.id} key={search.query ? `${comment.id}:search:${inlineReplies.length > 0}` : comment.id}>
            <AuthorAvatarButton
              profileKey={comment.id}
              author={author}
              activeProfileKey={activeProfile?.key ?? null}
              onOpenProfile={toggleProfile}
            />
            <div className='body'>
              <CommentBranch
                comment={comment}
                defaultOpen={Boolean(search.query && inlineReplies.length)}
                videoId={videoId}
                customEmojis={customEmojis}
                activeProfileKey={activeProfile?.key ?? null}
                onOpenProfile={toggleProfile}
                compact={compact}
                translation={translation}
              >
                {comment.isPinned
                  ? (
                    <div className='pinned' data-pinned-comment='true'>
                      <Pin size={13} aria-hidden='true' />
                      <span>{comment.pinnedText || 'Pinned'}</span>
                    </div>
                  )
                  : undefined}
                <div className='byline'>
                  {author
                    ? (
                      <CreatorLink channel={author} className={comment.isCreator ? 'author creator' : 'author'}>
                        <span className='name-text'>{author.name}</span>
                        <VerifiedBadge channel={author} size={12} />
                      </CreatorLink>
                    )
                    : undefined}
                  <MemberBadge badge={comment.memberBadge} />
                  {comment.publishedText ? <span className='age'>{comment.publishedText}</span> : undefined}
                </div>
                <TranslatableCommentBody runs={comment.runs} text={comment.text} videoId={videoId} translation={translation} />
              </CommentBranch>
            </div>
          </div>
        )
      })}
    </div>
  )

  const results = (
    <>
      {commentList}
      {activeProfile && (
        <CommentProfileCard
          key={activeProfile.author.id}
          author={activeProfile.author}
          anchor={activeProfile.anchor}
          onClose={() => setActiveProfile(null)}
        />
      )}
      {!search.query && (error && !fetching
        ? <DataFailure error={error} reexecute={reexecute} />
        : (
          <>
            {fetching && roots.length > 0 ? <p className='empty-notice' role='status'>Loading more comments…</p> : undefined}
            {stalled && page?.cursor && !fetching
              ? (
                <button type='button' className='show-more' onClick={onMore}>
                  Show more
                </button>
              )
              : undefined}
            <FeedSentinel
              onVisible={onMore}
              disabled={!scrollActivated || fetching || !page?.cursor || Boolean(error) || stalled}
              root={compact ? compactScroll : null}
              rootMargin={compact ? '400px 0px' : '1200px 0px'}
            />
          </>
        ))}
    </>
  )

  if (compact) {
    const content = (
      <section css={style} className='compact'>
        <div className='compact-header'>
          <h2 className='compact-title'>
            Comments
            {compactCount ? <span className='comments-count'>{compactCount}</span> : undefined}
          </h2>
          <div className='compact-header-actions'>
            {onClose
              ? (
                <button type='button' className='compact-icon-button' aria-label='Close comments' onClick={onClose}>
                  <Close size={20} />
                </button>
              )
              : undefined}
          </div>
        </div>
        <div className='compact-scroll' ref={setCompactScroll}>
          {!isDisabled && tools}
          {initialError
            ? <DataFailure error={error} reexecute={reexecute} />
            : isDisabled
              ? (videoId && !post ? <RydComments videoId={videoId} compact onEndReached={onEndReached} scrollRoot={compactScroll} /> : <p className='disabled-notice'>Comments are turned off.</p>)
              : fetching && roots.length === 0
                ? <p className='empty-notice'>Loading comments…</p>
                : isEmpty
                  ? <p className='empty-notice'>No comments yet.</p>
                  : results}
        </div>
        {!initialError && !isDisabled
          ? (
            <div className='compact-footer'>
              <Composer videoId={videoId} post={post} customEmojis={customEmojis} />
            </div>
          )
          : undefined}
      </section>
    )
    return place ? place(content) : content
  }

  // a first-page failure REPORTS rather than unmounting: returning null reads as "no comments"
  if (initialError) {
    return (
      <section css={style}>
        <DataFailure error={error} reexecute={reexecute} />
      </section>
    )
  }
  if (isEmpty && !count && view === 'top' && !search.query) return null
  if (isDisabled) {
    if (videoId && !post) return <RydComments videoId={videoId} onEndReached={onEndReached} />
    return (
      <section css={style}>
        <p className='disabled-notice'>Comments are turned off.</p>
      </section>
    )
  }
  return (
    <section css={style}>
      <div className='heading-row'>
        <h2 className='heading'>{heading}</h2>
      </div>
      {tools}
      <Composer videoId={videoId} post={post} customEmojis={customEmojis} />
      {results}
    </section>
  )
}

export default Comments
