import { useState, useMemo, useEffect, useCallback } from 'react';
import sourcesData from '../data/sources.json';
import rawCardsData from '../data/cards.json';
import aiCardSources from '../data/card-sources.json';
import { supabase, isCloudEnabled, getVoterId } from './lib/supabase';

// Number of community votes required to promote a suggested title to default:
const PROMOTE_THRESHOLD = 3;

const CATEGORY_LABELS = {
  all: 'All Categories',
  movies: 'Movies',
  'live-action-series': 'Live-Action Series',
  'animated-series': 'Animated Series',
  'books-comics': 'Books & Comics',
  games: 'Video Games',
};

const ERA_LABELS = {
  all: 'All Eras',
  'old-republic': 'Old Republic',
  'high-republic': 'High Republic',
  'fall-of-the-jedi': 'Fall of the Jedi',
  'clone-wars': 'Clone Wars',
  rebellion: 'Rebellion',
  'new-republic': 'New Republic',
  'rise-of-the-first-order': 'Rise of the First Order',
  other: 'Other / Visions',
};

const ASPECT_ORDER = ['Vigilance', 'Command', 'Aggression', 'Cunning', 'Heroism', 'Villainy'];

const ASPECT_LABELS = {
  Vigilance: 'Vigilance (Blue)',
  Command: 'Command (Green)',
  Aggression: 'Aggression (Red)',
  Cunning: 'Cunning (Yellow)',
  Heroism: 'Heroism (White)',
  Villainy: 'Villainy (Black)',
};

const ASPECT_DOT_STYLES = {
  Vigilance: 'bg-sky-400',
  Command: 'bg-emerald-400',
  Aggression: 'bg-rose-500',
  Cunning: 'bg-amber-400',
  Heroism: 'bg-slate-100',
  Villainy: 'bg-slate-950 border border-slate-400',
};

function getAspectComboKey(aspects) {
  if (!Array.isArray(aspects) || aspects.length === 0) return 'Neutral';
  const sorted = [...aspects].sort((a, b) => {
    const ia = ASPECT_ORDER.indexOf(a);
    const ib = ASPECT_ORDER.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  return sorted.join('+');
}

function formatAspectComboLabel(comboKey) {
  if (comboKey === 'Neutral') return 'Neutral (No Aspect)';
  const parts = comboKey.split('+');
  if (parts.length === 1) {
    return `Only ${ASPECT_LABELS[parts[0]] || parts[0]}`;
  }
  if (parts.length === 2 && parts[0] === parts[1]) {
    return `Double ${ASPECT_LABELS[parts[0]] || parts[0]}`;
  }
  return parts.join(' + ');
}

const COMMUNITY_STATUS_LABELS = {
  all: 'All Cards',
  unassigned: 'Needs Source (Unassigned)',
  discussed: 'Active Discussions & Votes',
};

const QUICK_FEATURED_SOURCES = [
  { id: 'the-mandalorian', label: 'The Mandalorian' },
  { id: 'the-clone-wars', label: 'The Clone Wars' },
  { id: 'andor', label: 'Andor' },
  { id: 'ahsoka', label: 'Ahsoka' },
  { id: 'rebels', label: 'Star Wars Rebels' },
];

const LOCAL_VOTES_KEY = 'swu-local-demo-votes-v1';
const LOCAL_COMMENTS_KEY = 'swu-local-demo-comments-v1';
const LOCAL_COMMENT_LIKES_KEY = 'swu-local-demo-comment-likes-v1';
const NICKNAME_KEY = 'swu-community-nickname-v1';

function formatCommentDate(isoString) {
  if (!isoString) return '';
  try {
    return new Date(isoString).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export default function App() {
  const [currentView, setCurrentView] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('card') ? 'database' : 'home';
  });
  const [homeInput, setHomeInput] = useState('');

  // Database Filters & Sorting
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedEra, setSelectedEra] = useState('all');
  const [selectedSourceId, setSelectedSourceId] = useState('all');
  const [selectedSet, setSelectedSet] = useState('all');
  const [selectedAspects, setSelectedAspects] = useState([]);
  const [selectedType, setSelectedType] = useState('all');
  const [selectedTrait, setSelectedTrait] = useState('all');
  const [cardSort, setCardSort] = useState('default'); // 'default' | 'cost-asc' | 'cost-desc' | 'name-asc'
  const [strictSourceOnly, setStrictSourceOnly] = useState(false);
  const [communityFilter, setCommunityFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(48);

  // Media Encyclopedia Filters
  const [mediaCategory, setMediaCategory] = useState('all');
  const [mediaEra, setMediaEra] = useState('all');
  const [mediaSearch, setMediaSearch] = useState('');
  const [mediaSort, setMediaSort] = useState('year-asc');

  // Modal & actions
  const [activeCardId, setActiveCardId] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('card') || null;
  });
  const [suggestFilter, setSuggestFilter] = useState('');
  const [votingBusy, setVotingBusy] = useState(false);
  const [copiedList, setCopiedList] = useState(false);
  const [copiedSwudb, setCopiedSwudb] = useState(false);
  const [copiedCardLink, setCopiedCardLink] = useState(false);
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);
  const [showTermsModal, setShowTermsModal] = useState(false);

  // Nickname & comments state
  const [nickname, setNickname] = useState(() => {
    try {
      return localStorage.getItem(NICKNAME_KEY) || '';
    } catch {
      return '';
    }
  });
  const [commentText, setCommentText] = useState('');
  const [commentBusy, setCommentBusy] = useState(false);
  const [deletingCommentId, setDeletingCommentId] = useState(null);
  const [likingCommentId, setLikingCommentId] = useState(null);
  const [commentError, setCommentError] = useState('');
  const [commentsByCard, setCommentsByCard] = useState({});
  const [commentLikes, setCommentLikes] = useState({}); // { [commentId]: { count: number, likedByMe: boolean } }

  // Vote state & recent vote rows
  const [voteState, setVoteState] = useState({});
  const [recentVoteRows, setRecentVoteRows] = useState([]);
  const voterId = useMemo(() => getVoterId(), []);

  // Sync activeCardId with URL query parameter (?card=ID)
  useEffect(() => {
    const url = new URL(window.location.href);
    if (activeCardId) {
      url.searchParams.set('card', activeCardId);
    } else {
      url.searchParams.delete('card');
    }
    window.history.replaceState({}, '', url.toString());
    setCopiedCardLink(false);
  }, [activeCardId]);

  const handleNicknameChange = (val) => {
    setNickname(val);
    try {
      localStorage.setItem(NICKNAME_KEY, val);
    } catch {
      // Ignore storage error
    }
  };

  const sourceMap = useMemo(() => {
    const map = {};
    sourcesData.forEach((s) => {
      map[s.id] = s;
    });
    return map;
  }, []);

  // Load votes from Supabase cloud or local preview storage
  const loadVotes = useCallback(async () => {
    if (!isCloudEnabled) {
      try {
        const saved = localStorage.getItem(LOCAL_VOTES_KEY);
        if (saved) setVoteState(JSON.parse(saved));
      } catch {
        // Ignore storage error
      }
      return;
    }

    const { data, error } = await supabase
      .from('card_source_votes')
      .select('card_id, source_id, voter_id, created_at')
      .order('created_at', { ascending: false });

    if (error || !data) return;

    setRecentVoteRows(data.slice(0, 10));

    const aggregated = {};
    for (const row of data) {
      if (!aggregated[row.card_id]) {
        aggregated[row.card_id] = { counts: {}, myVotes: [] };
      }
      const entry = aggregated[row.card_id];
      entry.counts[row.source_id] = (entry.counts[row.source_id] || 0) + 1;
      if (row.voter_id === voterId) {
        entry.myVotes.push(row.source_id);
      }
    }
    setVoteState(aggregated);
  }, [voterId]);

  // Load comments from Supabase cloud or local storage
  const loadComments = useCallback(async () => {
    if (!isCloudEnabled) {
      try {
        const saved = localStorage.getItem(LOCAL_COMMENTS_KEY);
        if (saved) setCommentsByCard(JSON.parse(saved));
      } catch {
        // Ignore storage error
      }
      return;
    }

    const { data, error } = await supabase
      .from('card_comments')
      .select('id, card_id, voter_id, author_name, content, created_at')
      .order('created_at', { ascending: true });

    if (error || !data) return;

    const grouped = {};
    for (const row of data) {
      if (!grouped[row.card_id]) grouped[row.card_id] = [];
      grouped[row.card_id].push(row);
    }
    setCommentsByCard(grouped);
  }, []);

  // Load comment likes ("Helpful" votes)
  const loadCommentLikes = useCallback(async () => {
    if (!isCloudEnabled) {
      try {
        const saved = localStorage.getItem(LOCAL_COMMENT_LIKES_KEY);
        if (saved) setCommentLikes(JSON.parse(saved));
      } catch {
        // Ignore storage error
      }
      return;
    }

    const { data, error } = await supabase
      .from('card_comment_likes')
      .select('comment_id, voter_id');

    if (error || !data) return;

    const aggregated = {};
    for (const row of data) {
      if (!aggregated[row.comment_id]) {
        aggregated[row.comment_id] = { count: 0, likedByMe: false };
      }
      aggregated[row.comment_id].count += 1;
      if (row.voter_id === voterId) {
        aggregated[row.comment_id].likedByMe = true;
      }
    }
    setCommentLikes(aggregated);
  }, [voterId]);

  useEffect(() => {
    loadVotes();
    loadComments();
    loadCommentLikes();
  }, [loadVotes, loadComments, loadCommentLikes]);

  // Cast or remove a source vote
  const handleToggleVote = async (cardId, sourceId) => {
    if (votingBusy) return;
    setVotingBusy(true);

    setVoteState((prev) => {
      const current = prev[cardId] || { counts: {}, myVotes: [] };
      const alreadyVoted = current.myVotes.includes(sourceId);
      const nextMyVotes = alreadyVoted
        ? current.myVotes.filter((id) => id !== sourceId)
        : [...current.myVotes, sourceId];
      const nextCount = Math.max(0, (current.counts[sourceId] || 0) + (alreadyVoted ? -1 : 1));

      const nextState = {
        ...prev,
        [cardId]: {
          counts: { ...current.counts, [sourceId]: nextCount },
          myVotes: nextMyVotes,
        },
      };

      if (!isCloudEnabled) {
        try {
          localStorage.setItem(LOCAL_VOTES_KEY, JSON.stringify(nextState));
        } catch {
          // Ignore storage error
        }
      }
      return nextState;
    });

    if (isCloudEnabled) {
      const { error } = await supabase.rpc('toggle_card_vote', {
        p_card_id: cardId,
        p_source_id: sourceId,
        p_voter_id: voterId,
      });
      if (error) {
        console.error('Vote error:', error.message);
      }
      await loadVotes();
    }

    setVotingBusy(false);
  };

  // Toggle Helpful like on a comment
  const handleToggleCommentLike = async (commentId) => {
    if (likingCommentId || String(commentId).startsWith('temp-')) return;
    setLikingCommentId(commentId);

    setCommentLikes((prev) => {
      const current = prev[commentId] || { count: 0, likedByMe: false };
      const nextLiked = !current.likedByMe;
      const nextCount = Math.max(0, current.count + (nextLiked ? 1 : -1));
      const nextState = {
        ...prev,
        [commentId]: { count: nextCount, likedByMe: nextLiked },
      };

      if (!isCloudEnabled) {
        try {
          localStorage.setItem(LOCAL_COMMENT_LIKES_KEY, JSON.stringify(nextState));
        } catch {
          // Ignore storage error
        }
      }
      return nextState;
    });

    if (isCloudEnabled) {
      const { error } = await supabase.rpc('toggle_comment_like', {
        p_comment_id: commentId,
        p_voter_id: voterId,
      });
      if (error) {
        console.error('Comment like error:', error.message);
      }
      await loadCommentLikes();
    }

    setLikingCommentId(null);
  };

  // Post a new comment on a card
  const handleAddComment = async (e) => {
    e.preventDefault();
    if (!activeCardId || commentBusy) return;

    const cleanContent = commentText.trim();
    const cleanAuthor = nickname.trim() || 'Anonymous Fan';

    if (!cleanContent) return;

    setCommentBusy(true);
    setCommentError('');

    const optimisticComment = {
      id: `temp-${Date.now()}`,
      card_id: activeCardId,
      voter_id: voterId,
      author_name: cleanAuthor,
      content: cleanContent,
      created_at: new Date().toISOString(),
    };

    if (!isCloudEnabled) {
      setCommentsByCard((prev) => {
        const next = {
          ...prev,
          [activeCardId]: [...(prev[activeCardId] || []), optimisticComment],
        };
        try {
          localStorage.setItem(LOCAL_COMMENTS_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage error
        }
        return next;
      });
      setCommentText('');
      setCommentBusy(false);
      return;
    }

    const { data, error } = await supabase
      .from('card_comments')
      .insert({
        card_id: activeCardId,
        voter_id: voterId,
        author_name: cleanAuthor,
        content: cleanContent,
      })
      .select()
      .single();

    if (error) {
      setCommentError(`Error: ${error.message}`);
      console.error('Comment error:', error.message);
    } else if (data) {
      setCommentsByCard((prev) => ({
        ...prev,
        [activeCardId]: [...(prev[activeCardId] || []), data],
      }));
      setCommentText('');
    }

    setCommentBusy(false);
  };

  // Delete user's own comment
  const handleDeleteComment = async (commentId) => {
    if (!activeCardId || deletingCommentId) return;

    setDeletingCommentId(commentId);
    setCommentError('');

    const previousComments = commentsByCard[activeCardId] || [];

    setCommentsByCard((prev) => {
      const next = {
        ...prev,
        [activeCardId]: (prev[activeCardId] || []).filter((c) => c.id !== commentId),
      };
      if (!isCloudEnabled) {
        try {
          localStorage.setItem(LOCAL_COMMENTS_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage error
        }
      }
      return next;
    });

    if (isCloudEnabled && !String(commentId).startsWith('temp-')) {
      const { error } = await supabase.rpc('delete_card_comment', {
        p_comment_id: commentId,
        p_voter_id: voterId,
      });

      if (error) {
        console.error('Delete comment error:', error.message);
        setCommentError(`Error: ${error.message}`);
        setCommentsByCard((prev) => ({
          ...prev,
          [activeCardId]: previousComments,
        }));
      }
    }

    setDeletingCommentId(null);
  };

  // Compute cards, community ranking, and sorted helpful comments
  const cards = useMemo(() => {
    const list = Array.isArray(rawCardsData) ? rawCardsData : rawCardsData.cards || [];

    return list.map((card) => {
      const baseIds = Array.isArray(aiCardSources[card.id]) ? aiCardSources[card.id] : [];
      const cardVotes = voteState[card.id] || { counts: {}, myVotes: [] };
      const rawCardComments = commentsByCard[card.id] || [];

      const enrichedComments = rawCardComments
        .map((c) => {
          const likeInfo = commentLikes[c.id] || { count: 0, likedByMe: false };
          return {
            ...c,
            likeCount: likeInfo.count,
            likedByMe: likeInfo.likedByMe,
          };
        })
        .sort(
          (a, b) =>
            b.likeCount - a.likeCount ||
            new Date(a.created_at || 0) - new Date(b.created_at || 0)
        );

      const candidateSet = new Set([...baseIds, ...Object.keys(cardVotes.counts)]);
      const candidates = Array.from(candidateSet)
        .filter((srcId) => sourceMap[srcId])
        .map((srcId) => {
          const isBase = baseIds.includes(srcId);
          const votes = cardVotes.counts[srcId] || 0;
          const isPromoted = !isBase && votes >= PROMOTE_THRESHOLD;
          const isDefault = isBase || isPromoted;
          const rankScore = (isBase ? 2 : 0) + votes;

          return {
            sourceId: srcId,
            title: sourceMap[srcId].title,
            isBase,
            isPromoted,
            isDefault,
            votes,
            rankScore,
            votedByMe: cardVotes.myVotes.includes(srcId),
          };
        })
        .filter((item) => item.isDefault || item.votes > 0)
        .sort((a, b) => b.rankScore - a.rankScore || b.votes - a.votes);

      const defaultSources = candidates.filter((c) => c.isDefault).map((c) => c.sourceId);
      const pendingSuggestions = candidates.filter((c) => !c.isDefault);
      const totalCommunityVotes = Object.values(cardVotes.counts).reduce((sum, n) => sum + n, 0);

      return {
        ...card,
        candidates,
        resolvedSources: defaultSources,
        pendingSuggestions,
        totalCommunityVotes,
        commentCount: enrichedComments.length,
        comments: enrichedComments,
      };
    });
  }, [voteState, commentsByCard, commentLikes, sourceMap]);

  const cardMap = useMemo(() => {
    const map = {};
    cards.forEach((c) => {
      map[c.id] = c;
    });
    return map;
  }, [cards]);

  const unassignedCards = useMemo(
    () => cards.filter((c) => c.resolvedSources.length === 0),
    [cards]
  );

  const assignedCount = cards.length - unassignedCards.length;
  const coveragePercent = cards.length > 0 ? Math.round((assignedCount / cards.length) * 100) : 0;

  // Media Encyclopedia stats per Star Wars title
  const mediaEntries = useMemo(() => {
    const statsBySource = {};
    sourcesData.forEach((src) => {
      statsBySource[src.id] = {
        ...src,
        cards: [],
        pendingCount: 0,
      };
    });

    cards.forEach((card) => {
      card.resolvedSources.forEach((srcId) => {
        if (statsBySource[srcId]) {
          statsBySource[srcId].cards.push(card);
        }
      });
      card.pendingSuggestions.forEach((sug) => {
        if (statsBySource[sug.sourceId]) {
          statsBySource[sug.sourceId].pendingCount += 1;
        }
      });
    });

    const q = mediaSearch.trim().toLowerCase();

    return Object.values(statsBySource)
      .filter((entry) => {
        if (mediaCategory !== 'all' && entry.category !== mediaCategory) return false;
        if (mediaEra !== 'all' && entry.era !== mediaEra) return false;
        if (q && !entry.title.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        if (mediaSort === 'cards-desc') {
          return b.cards.length - a.cards.length || a.title.localeCompare(b.title);
        }
        if (mediaSort === 'year-asc') {
          return (a.release_year || 9999) - (b.release_year || 9999) || a.title.localeCompare(b.title);
        }
        if (mediaSort === 'year-desc') {
          return (b.release_year || 0) - (a.release_year || 0) || a.title.localeCompare(b.title);
        }
        return a.title.localeCompare(b.title);
      });
  }, [cards, mediaCategory, mediaEra, mediaSearch, mediaSort]);

  // Combined recent activity feed for the Home page
  const recentActivity = useMemo(() => {
    const items = [];

    Object.values(commentsByCard).forEach((list) => {
      list.forEach((c) => {
        if (cardMap[c.card_id]) {
          items.push({
            id: `comment-${c.id}`,
            type: 'comment',
            cardId: c.card_id,
            cardName: cardMap[c.card_id].name,
            cardSet: `${cardMap[c.card_id].set} #${cardMap[c.card_id].number}`,
            author: c.author_name,
            text: c.content,
            createdAt: c.created_at,
          });
        }
      });
    });

    recentVoteRows.forEach((v, idx) => {
      if (cardMap[v.card_id] && sourceMap[v.source_id]) {
        items.push({
          id: `vote-${v.card_id}-${v.source_id}-${idx}`,
          type: 'vote',
          cardId: v.card_id,
          cardName: cardMap[v.card_id].name,
          cardSet: `${cardMap[v.card_id].set} #${cardMap[v.card_id].number}`,
          author: 'Community Member',
          text: `Recommended "${sourceMap[v.source_id].title}"`,
          createdAt: v.created_at,
        });
      }
    });

    return items
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
      .slice(0, 6);
  }, [commentsByCard, recentVoteRows, cardMap, sourceMap]);

  const activeCard = useMemo(
    () => (activeCardId ? cardMap[activeCardId] || null : null),
    [cardMap, activeCardId]
  );

  const availableSets = useMemo(() => {
    const sets = new Set(cards.map((c) => c.set).filter(Boolean));
    return ['all', ...Array.from(sets)];
  }, [cards]);

  const availableTypes = useMemo(() => {
    const types = new Set(cards.map((c) => c.type).filter(Boolean));
    return ['all', ...Array.from(types)];
  }, [cards]);

  const availableTraits = useMemo(() => {
    const traitSet = new Set();
    cards.forEach((c) => {
      if (Array.isArray(c.traits)) {
        c.traits.forEach((t) => {
          if (t) traitSet.add(t);
        });
      }
    });
    return ['all', ...Array.from(traitSet).sort((a, b) => a.localeCompare(b))];
  }, [cards]);

  const availableAspectCombos = useMemo(() => {
    const comboSet = new Set();
    cards.forEach((c) => {
      comboSet.add(getAspectComboKey(c.aspects));
    });
    return Array.from(comboSet).sort((a, b) => {
      if (a === 'Neutral') return 1;
      if (b === 'Neutral') return -1;
      const aParts = a.split('+');
      const bParts = b.split('+');
      if (aParts.length !== bParts.length) return aParts.length - bParts.length;
      return formatAspectComboLabel(a).localeCompare(formatAspectComboLabel(b));
    });
  }, [cards]);

  const filteredSources = useMemo(() => {
    return sourcesData
      .filter((src) => {
        if (selectedCategory !== 'all' && src.category !== selectedCategory) return false;
        if (selectedEra !== 'all' && src.era !== selectedEra) return false;
        return true;
      })
      .sort((a, b) => (a.release_year || 9999) - (b.release_year || 9999) || a.title.localeCompare(b.title));
  }, [selectedCategory, selectedEra]);

  const filteredCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const validIds = new Set(filteredSources.map((s) => s.id));

    const matched = cards.filter((card) => {
      if (communityFilter === 'unassigned' && card.resolvedSources.length > 0) return false;
      if (
        communityFilter === 'discussed' &&
        card.commentCount === 0 &&
        card.totalCommunityVotes === 0
      ) {
        return false;
      }

      if (selectedSet !== 'all' && card.set !== selectedSet) return false;
      if (selectedType !== 'all' && card.type !== selectedType) return false;

      if (selectedTrait !== 'all') {
        const cardTraits = Array.isArray(card.traits) ? card.traits : [];
        if (!cardTraits.includes(selectedTrait)) return false;
      }

      if (selectedAspects.length > 0) {
        const cardCombo = getAspectComboKey(card.aspects);
        if (!selectedAspects.includes(cardCombo)) return false;
      }

      if (selectedSourceId !== 'all') {
        if (!card.resolvedSources.includes(selectedSourceId)) return false;
        if (strictSourceOnly && card.resolvedSources.length !== 1) return false;
      } else if (selectedCategory !== 'all' || selectedEra !== 'all') {
        if (!card.resolvedSources.some((id) => validIds.has(id))) return false;
        if (
          strictSourceOnly &&
          (card.resolvedSources.length === 0 ||
            !card.resolvedSources.every((id) => validIds.has(id)))
        ) {
          return false;
        }
      }

      if (q) {
        const sourceTitles = card.resolvedSources
          .map((id) => sourceMap[id]?.title || '')
          .join(' ');
        const hay = `${card.name} ${card.subtitle || ''} ${(card.traits || []).join(' ')} ${card.type} ${sourceTitles}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (cardSort === 'default') return matched;

    return [...matched].sort((a, b) => {
      if (cardSort === 'name-asc') {
        return a.name.localeCompare(b.name);
      }
      const hasCostA = a.cost !== undefined && a.cost !== null && a.cost !== '' && !Number.isNaN(Number(a.cost));
      const hasCostB = b.cost !== undefined && b.cost !== null && b.cost !== '' && !Number.isNaN(Number(b.cost));

      if (!hasCostA && !hasCostB) return a.name.localeCompare(b.name);
      if (!hasCostA) return 1;
      if (!hasCostB) return -1;

      const diff = Number(a.cost) - Number(b.cost);
      if (diff !== 0) return cardSort === 'cost-asc' ? diff : -diff;
      return a.name.localeCompare(b.name);
    });
  }, [
    cards,
    communityFilter,
    selectedSet,
    selectedType,
    selectedTrait,
    selectedAspects,
    selectedSourceId,
    selectedCategory,
    selectedEra,
    strictSourceOnly,
    filteredSources,
    searchQuery,
    cardSort,
    sourceMap,
  ]);

  // Keyboard shortcuts when card modal is open (Esc, Left/Right arrows)
  useEffect(() => {
    if (!activeCardId) return;

    const handleKeyDown = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') {
        if (e.key === 'Escape') setActiveCardId(null);
        return;
      }

      if (e.key === 'Escape') {
        setActiveCardId(null);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const list = filteredCards.length > 0 ? filteredCards : cards;
        const idx = list.findIndex((c) => c.id === activeCardId);
        if (idx !== -1) {
          const nextIdx =
            e.key === 'ArrowRight'
              ? (idx + 1) % list.length
              : (idx - 1 + list.length) % list.length;
          setActiveCardId(list[nextIdx].id);
          setSuggestFilter('');
          setCommentError('');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeCardId, filteredCards, cards]);

  const toggleAspectCombo = (combo) => {
    setSelectedAspects((prev) =>
      prev.includes(combo) ? prev.filter((item) => item !== combo) : [...prev, combo]
    );
    setVisibleCount(48);
  };

  const resetFilters = () => {
    setSelectedCategory('all');
    setSelectedEra('all');
    setSelectedSourceId('all');
    setSelectedSet('all');
    setSelectedAspects([]);
    setSelectedType('all');
    setSelectedTrait('all');
    setCardSort('default');
    setStrictSourceOnly(false);
    setCommunityFilter('all');
    setSearchQuery('');
    setVisibleCount(48);
  };

  // Copy filtered cards in plain decklist format
  const handleCopyCardList = async () => {
    if (filteredCards.length === 0) return;
    const lines = filteredCards.map((c) =>
      c.subtitle ? `1x ${c.name} | ${c.subtitle}` : `1x ${c.name}`
    );
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedList(true);
      setTimeout(() => setCopiedList(false), 2500);
    } catch {
      // Fallback ignored
    }
  };

  // Copy filtered cards in SWUDB JSON deck import format
  const handleCopySwudbJson = async () => {
    if (filteredCards.length === 0) return;

    const toSwudbId = (id) => String(id).replace('-', '_');
    const leaderCard = filteredCards.find((c) => c.type === 'Leader');
    const baseCard = filteredCards.find((c) => c.type === 'Base');
    const deckCards = filteredCards.filter(
      (c) => c.type !== 'Leader' && c.type !== 'Base'
    );

    const payload = {
      metadata: {
        name:
          selectedSourceId !== 'all' && sourceMap[selectedSourceId]
            ? `${sourceMap[selectedSourceId].title} - SWU Media Filter`
            : 'SWU Media Filter Export',
        author: 'SWU Media Filter',
      },
      ...(leaderCard ? { leader: { id: toSwudbId(leaderCard.id), count: 1 } } : {}),
      ...(baseCard ? { base: { id: toSwudbId(baseCard.id), count: 1 } } : {}),
      deck: deckCards.map((c) => ({
        id: toSwudbId(c.id),
        count: 1,
      })),
      sideboard: [],
    };

    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setCopiedSwudb(true);
      setTimeout(() => setCopiedSwudb(false), 2500);
    } catch {
      // Fallback ignored
    }
  };

  // Copy direct shareable URL for active card
  const handleCopyCardLink = async () => {
    if (!activeCard) return;
    const url = new URL(window.location.href);
    url.searchParams.set('card', activeCard.id);
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopiedCardLink(true);
      setTimeout(() => setCopiedCardLink(false), 2500);
    } catch {
      // Fallback ignored
    }
  };

  // Open a random unassigned card in modal
  const handleOpenRandomUnassigned = () => {
    if (unassignedCards.length === 0) return;
    const randomCard = unassignedCards[Math.floor(Math.random() * unassignedCards.length)];
    setSuggestFilter('');
    setCommentError('');
    setActiveCardId(randomCard.id);
  };

  // Filter directly by a clicked trait badge from the modal
  const handleFilterByTrait = (trait) => {
    resetFilters();
    setSelectedTrait(trait);
    setActiveCardId(null);
    setCurrentView('database');
  };

  // Submit search from the Home page and navigate to Database view
  const handleHomeSearchSubmit = (e) => {
    e.preventDefault();
    const trimmed = homeInput.trim();

    resetFilters();

    const matchedSource = trimmed
      ? sourcesData.find(
          (s) =>
            s.title.toLowerCase() === trimmed.toLowerCase() ||
            s.id.toLowerCase() === trimmed.toLowerCase()
        )
      : null;

    if (matchedSource) {
      setSelectedSourceId(matchedSource.id);
    } else {
      setSearchQuery(trimmed);
    }

    setCurrentView('database');
  };

  const openSourceInDatabase = (sourceId, nextCommunityFilter = 'all') => {
    resetFilters();
    setSelectedSourceId(sourceId);
    setCommunityFilter(nextCommunityFilter);
    setCurrentView('database');
  };

  const visibleCards = filteredCards.slice(0, visibleCount);
  const hasActiveFilter =
    selectedCategory !== 'all' ||
    selectedEra !== 'all' ||
    selectedSourceId !== 'all' ||
    selectedSet !== 'all' ||
    selectedAspects.length > 0 ||
    selectedType !== 'all' ||
    selectedTrait !== 'all' ||
    cardSort !== 'default' ||
    strictSourceOnly ||
    communityFilter !== 'all' ||
    searchQuery !== '';

  const availableToSuggest = useMemo(() => {
    if (!activeCard) return [];
    const existing = new Set(activeCard.candidates.map((c) => c.sourceId));
    const q = suggestFilter.trim().toLowerCase();
    return sourcesData.filter((s) => {
      if (existing.has(s.id)) return false;
      if (!q) return true;
      return s.title.toLowerCase().includes(q);
    });
  }, [activeCard, suggestFilter]);

  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      {/* Top Navigation Bar */}
      <header className="border-b border-slate-800 bg-slate-900/90 backdrop-blur sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-6">
            <button
              onClick={() => setCurrentView('home')}
              className="text-left cursor-pointer group"
            >
              <span className="text-lg sm:text-xl font-bold text-amber-400 group-hover:text-amber-300 transition">
                SWU Media Filter
              </span>
            </button>

            <nav className="flex items-center gap-1.5">
              <button
                onClick={() => setCurrentView('home')}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition cursor-pointer ${
                  currentView === 'home'
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                Home
              </button>
              <button
                onClick={() => setCurrentView('media')}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition cursor-pointer ${
                  currentView === 'media'
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                Titles ({sourcesData.length})
              </button>
              <button
                onClick={() => setCurrentView('database')}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition cursor-pointer ${
                  currentView === 'database'
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                Cards ({cards.length})
              </button>
            </nav>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span
              className={`px-3 py-1 rounded-full border text-xs font-medium ${
                isCloudEnabled
                  ? 'bg-emerald-950/60 border-emerald-600/40 text-emerald-300'
                  : 'bg-slate-800 border-slate-700 text-slate-300'
              }`}
            >
              {isCloudEnabled ? 'Community DB: Live' : 'Community Mode: Local Preview'}
            </span>

            {currentView === 'database' && (
              <>
                <span className="px-3 py-1 rounded-full bg-slate-800 border border-slate-700 text-amber-300 font-medium">
                  {filteredCards.length} / {cards.length} {cards.length === 1 ? 'card' : 'cards'}
                </span>
                {filteredCards.length > 0 && (
                  <>
                    <button
                      onClick={handleCopyCardList}
                      title="Copy filtered card names as plain text list"
                      className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-slate-700 text-xs font-medium cursor-pointer transition"
                    >
                      {copiedList ? '✓ Copied Text!' : 'Copy List'}
                    </button>
                    <button
                      onClick={handleCopySwudbJson}
                      title="Copy filtered cards in SWUDB JSON deck import format"
                      className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-700 text-xs font-medium cursor-pointer transition"
                    >
                      {copiedSwudb ? '✓ Copied JSON!' : 'SWUDB JSON'}
                    </button>
                  </>
                )}
                {hasActiveFilter && (
                  <button
                    onClick={resetFilters}
                    className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-xs cursor-pointer"
                  >
                    Reset
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      {currentView === 'home' ? (
        <main className="flex-1 flex flex-col items-center justify-center px-4 py-12">
          <div className="w-full max-w-2xl text-center space-y-8">
            <div className="space-y-3">
              <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight text-amber-400">
                SWU Media Filter
              </h1>
              <p className="text-sm sm:text-base text-slate-400">
                Search Star Wars: Unlimited cards by Star Wars media & discuss their exact episode or story origins with the community
              </p>
            </div>

            <form onSubmit={handleHomeSearchSubmit} className="relative flex items-center w-full">
              <input
                type="text"
                value={homeInput}
                onChange={(e) => setHomeInput(e.target.value)}
                placeholder="Search card name, trait, or series (e.g. Grogu, The Mandalorian, Andor)..."
                autoFocus
                className="w-full rounded-2xl bg-slate-900 border border-slate-700 focus:border-amber-400 pl-5 pr-28 py-4 text-base text-slate-100 placeholder-slate-500 shadow-xl focus:outline-none transition"
              />
              <button
                type="submit"
                className="absolute right-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition cursor-pointer"
              >
                Search
              </button>
            </form>

            {/* Community Coverage Progress Bar */}
            <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 text-left space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-300">Media Source Coverage</span>
                <span className="text-amber-400 font-bold">
                  {assignedCount} / {cards.length} cards tagged ({coveragePercent}%)
                </span>
              </div>
              <div className="w-full h-2.5 bg-slate-950 rounded-full overflow-hidden border border-slate-800">
                <div
                  className="h-full bg-gradient-to-r from-amber-500 to-emerald-400 transition-all duration-500"
                  style={{ width: `${coveragePercent}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>Across {sourcesData.length} movies, series, books &amp; games</span>
                <button
                  type="button"
                  onClick={() => setCurrentView('media')}
                  className="text-amber-400 hover:text-amber-300 font-medium cursor-pointer"
                >
                  Explore Media Encyclopedia →
                </button>
              </div>
            </div>

            <div className="space-y-4 pt-1">
              <div className="space-y-2">
                <p className="text-xs uppercase tracking-wider text-slate-500 font-semibold">
                  Popular Titles
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {QUICK_FEATURED_SOURCES.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => openSourceInDatabase(item.id)}
                      className="px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-amber-300 border border-slate-800 hover:border-amber-400/50 text-xs sm:text-sm transition cursor-pointer"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs uppercase tracking-wider text-slate-500 font-semibold">
                  Community Hub
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => openSourceInDatabase('all', 'unassigned')}
                    className="px-3.5 py-1.5 rounded-xl bg-sky-950/60 hover:bg-sky-900/70 text-sky-300 border border-sky-700/50 text-xs sm:text-sm font-medium transition cursor-pointer"
                  >
                    Missing Sources ({unassignedCards.length})
                  </button>
                  {unassignedCards.length > 0 && (
                    <button
                      type="button"
                      onClick={handleOpenRandomUnassigned}
                      className="px-3.5 py-1.5 rounded-xl bg-purple-950/60 hover:bg-purple-900/70 text-purple-300 border border-purple-700/50 text-xs sm:text-sm font-medium transition cursor-pointer"
                    >
                      🎲 Tag Random Card
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openSourceInDatabase('all', 'discussed')}
                    className="px-3.5 py-1.5 rounded-xl bg-emerald-950/60 hover:bg-emerald-900/70 text-emerald-300 border border-emerald-700/50 text-xs sm:text-sm font-medium transition cursor-pointer"
                  >
                    Active Discussions
                  </button>
                  <button
                    type="button"
                    onClick={() => openSourceInDatabase('all', 'all')}
                    className="px-3.5 py-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-amber-300 border border-slate-700 text-xs sm:text-sm font-medium transition cursor-pointer"
                  >
                    Browse All ({cards.length}) →
                  </button>
                </div>
              </div>
            </div>

            {/* Recent Community Activity Feed */}
            {recentActivity.length > 0 && (
              <div className="pt-2 text-left">
                <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs uppercase tracking-wider text-slate-400 font-semibold">
                      Recent Community Activity
                    </h2>
                    <span className="text-[11px] text-slate-500">Click an entry to open card</span>
                  </div>
                  <div className="divide-y divide-slate-800/80">
                    {recentActivity.map((act) => (
                      <button
                        key={act.id}
                        type="button"
                        onClick={() => {
                          setSuggestFilter('');
                          setCommentError('');
                          setActiveCardId(act.cardId);
                        }}
                        className="w-full py-2.5 px-2 first:pt-1 last:pb-1 text-left hover:bg-slate-800/50 rounded-lg transition flex items-start justify-between gap-3 cursor-pointer"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap text-xs">
                            <span className="font-semibold text-amber-400">{act.cardName}</span>
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-400">
                              {act.cardSet}
                            </span>
                            <span className="text-slate-500">• by {act.author}</span>
                          </div>
                          <p className="text-xs text-slate-300 line-clamp-1">
                            {act.type === 'comment' ? `💬 "${act.text}"` : `👍 ${act.text}`}
                          </p>
                        </div>
                        <span className="text-[10px] text-slate-500 shrink-0 pt-0.5">
                          {formatCommentDate(act.createdAt)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </main>
      ) : currentView === 'media' ? (
        /* Media Encyclopedia View */
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-6 space-y-6">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-amber-400">
                Star Wars Media Encyclopedia
              </h1>
              <p className="text-sm text-slate-400 mt-1">
                Browse all {sourcesData.length} Star Wars titles and inspect how many SWU cards represent each story.
              </p>
            </div>

            <div className="bg-slate-900/80 border border-slate-800 rounded-xl px-4 py-2.5 text-xs space-y-1 min-w-[240px]">
              <div className="flex justify-between">
                <span className="text-slate-400">Tagged Cards:</span>
                <span className="font-bold text-amber-400">
                  {assignedCount} / {cards.length} ({coveragePercent}%)
                </span>
              </div>
              <div className="w-full h-1.5 bg-slate-950 rounded-full overflow-hidden">
                <div
                  className="h-full bg-amber-400"
                  style={{ width: `${coveragePercent}%` }}
                />
              </div>
            </div>
          </div>

          {/* Media Category Tabs */}
          <div className="flex flex-wrap gap-2">
            {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setMediaCategory(key)}
                className={`px-3.5 py-2 rounded-xl text-sm font-medium transition cursor-pointer ${
                  mediaCategory === key
                    ? 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/20'
                    : 'bg-slate-900 text-slate-300 border border-slate-800 hover:border-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Media Filter & Sort Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-900/70 p-4 rounded-2xl border border-slate-800">
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">Era</label>
              <select
                value={mediaEra}
                onChange={(e) => setMediaEra(e.target.value)}
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-400"
              >
                {Object.entries(ERA_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">Sort By</label>
              <select
                value={mediaSort}
                onChange={(e) => setMediaSort(e.target.value)}
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-400"
              >
                <option value="year-asc">Release Year (Oldest First)</option>
                <option value="year-desc">Release Year (Newest First)</option>
                <option value="cards-desc">Most SWU Cards</option>
                <option value="title-asc">Title (A → Z)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">
                Search Title ({mediaEntries.length})
              </label>
              <input
                type="text"
                value={mediaSearch}
                onChange={(e) => setMediaSearch(e.target.value)}
                placeholder="e.g. Rogue One, Rebels, Thrawn..."
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>
          </div>

          {/* Media Cards Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {mediaEntries.map((entry) => (
              <div
                key={entry.id}
                onClick={() => openSourceInDatabase(entry.id)}
                className="group bg-slate-900/90 hover:bg-slate-900 border border-slate-800 hover:border-amber-400/60 rounded-2xl p-4 flex flex-col justify-between gap-4 transition cursor-pointer"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-slate-100 group-hover:text-amber-300 transition">
                        {entry.title}
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {entry.release_year} • {CATEGORY_LABELS[entry.category] || entry.category} •{' '}
                        {ERA_LABELS[entry.era] || entry.era}
                      </p>
                    </div>
                    <span className="shrink-0 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-bold">
                      {entry.cards.length} {entry.cards.length === 1 ? 'card' : 'cards'}
                    </span>
                  </div>

                  {entry.pendingCount > 0 && (
                    <span className="inline-block text-[11px] px-2 py-0.5 rounded bg-sky-950 text-sky-300 border border-sky-700/40">
                      +{entry.pendingCount} community{' '}
                      {entry.pendingCount === 1 ? 'suggestion' : 'suggestions'}
                    </span>
                  )}
                </div>

                {/* Mini card previews */}
                <div className="flex items-center justify-between gap-2 pt-1">
                  {entry.cards.length > 0 ? (
                    <div className="flex items-center gap-2">
                      {entry.cards.slice(0, 4).map((c) => (
                        <div
                          key={c.id}
                          className="w-11 h-15 rounded-md overflow-hidden bg-slate-950 border border-slate-800 shrink-0"
                          title={`${c.name} (${c.set} #${c.number})`}
                        >
                          {c.image_url ? (
                            <img
                              src={c.image_url}
                              alt={c.name}
                              loading="lazy"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[8px] text-slate-500 p-0.5 text-center">
                              {c.name}
                            </div>
                          )}
                        </div>
                      ))}
                      {entry.cards.length > 4 && (
                        <span className="text-xs text-slate-400 font-medium pl-1">
                          +{entry.cards.length - 4} more
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="text-xs text-slate-500 italic">
                      No confirmed cards yet
                    </span>
                  )}

                  <span className="text-xs font-semibold text-amber-400 group-hover:translate-x-0.5 transition shrink-0">
                    View →
                  </span>
                </div>
              </div>
            ))}
          </div>
        </main>
      ) : (
        /* Card Database View */
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-6 space-y-5">
          {/* Category Tabs */}
          <div className="flex flex-wrap gap-2">
            {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
              <button
                key={key}
                onClick={() => {
                  setSelectedCategory(key);
                  setSelectedSourceId('all');
                  setVisibleCount(48);
                }}
                className={`px-3.5 py-2 rounded-xl text-sm font-medium transition cursor-pointer ${
                  selectedCategory === key
                    ? 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/20'
                    : 'bg-slate-900 text-slate-300 border border-slate-800 hover:border-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Filter & Deckbuilder Panel */}
          <div className="bg-slate-900/70 p-4 rounded-2xl border border-slate-800 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Star Wars Title ({filteredSources.length})
                </label>
                <select
                  value={selectedSourceId}
                  onChange={(e) => {
                    setSelectedSourceId(e.target.value);
                    setVisibleCount(48);
                  }}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-400"
                >
                  <option value="all">All titles in this view</option>
                  {filteredSources.map((src) => (
                    <option key={src.id} value={src.id}>
                      {src.title} ({src.release_year})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">Era</label>
                <select
                  value={selectedEra}
                  onChange={(e) => {
                    setSelectedEra(e.target.value);
                    setSelectedSourceId('all');
                    setVisibleCount(48);
                  }}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-400"
                >
                  {Object.entries(ERA_LABELS).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">Card Type</label>
                <select
                  value={selectedType}
                  onChange={(e) => {
                    setSelectedType(e.target.value);
                    setVisibleCount(48);
                  }}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-400"
                >
                  {availableTypes.map((t) => (
                    <option key={t} value={t}>
                      {t === 'all' ? 'All types' : t}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Trait ({availableTraits.length - 1})
                </label>
                <select
                  value={selectedTrait}
                  onChange={(e) => {
                    setSelectedTrait(e.target.value);
                    setVisibleCount(48);
                  }}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-400"
                >
                  {availableTraits.map((tr) => (
                    <option key={tr} value={tr}>
                      {tr === 'all' ? 'All traits' : tr}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">SWU Set</label>
                <select
                  value={selectedSet}
                  onChange={(e) => {
                    setSelectedSet(e.target.value);
                    setVisibleCount(48);
                  }}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-400"
                >
                  {availableSets.map((s) => (
                    <option key={s} value={s}>
                      {s === 'all' ? 'All sets' : s}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">Sort Cards</label>
                <select
                  value={cardSort}
                  onChange={(e) => {
                    setCardSort(e.target.value);
                    setVisibleCount(48);
                  }}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-400"
                >
                  <option value="default">Set &amp; Card Number</option>
                  <option value="cost-asc">Cost (Low → High)</option>
                  <option value="cost-desc">Cost (High → Low)</option>
                  <option value="name-asc">Card Name (A → Z)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Community Status
                </label>
                <select
                  value={communityFilter}
                  onChange={(e) => {
                    setCommunityFilter(e.target.value);
                    setVisibleCount(48);
                  }}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-400"
                >
                  {Object.entries(COMMUNITY_STATUS_LABELS).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Search (name, subtitle, traits)
                </label>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setVisibleCount(48);
                  }}
                  placeholder="e.g. Vader, Mandalorian, Jedi..."
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="flex items-center h-[38px]">
                <label
                  className={`flex items-center gap-2 text-xs font-medium select-none ${
                    selectedSourceId === 'all' &&
                    selectedCategory === 'all' &&
                    selectedEra === 'all'
                      ? 'text-slate-600 cursor-not-allowed'
                      : 'text-slate-300 cursor-pointer'
                  }`}
                  title="Only show cards exclusive to the selected title/category (excludes multi-show characters)"
                >
                  <input
                    type="checkbox"
                    checked={strictSourceOnly}
                    disabled={
                      selectedSourceId === 'all' &&
                      selectedCategory === 'all' &&
                      selectedEra === 'all'
                    }
                    onChange={(e) => {
                      setStrictSourceOnly(e.target.checked);
                      setVisibleCount(48);
                    }}
                    className="rounded border-slate-700 bg-slate-950 text-amber-500 focus:ring-amber-400"
                  />
                  Strict Mode (exclusive)
                </label>
              </div>
            </div>

            {/* Multi-select Aspect Combinations */}
            <div className="pt-2.5 border-t border-slate-800/80 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-400">
                  Aspects &amp; Combinations (select multiple to combine):
                </label>
                {selectedAspects.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedAspects([]);
                      setVisibleCount(48);
                    }}
                    className="text-[11px] text-amber-400 hover:text-amber-300 cursor-pointer font-medium"
                  >
                    Clear Aspects ({selectedAspects.length})
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {availableAspectCombos.map((combo) => {
                  const isSelected = selectedAspects.includes(combo);
                  const parts = combo === 'Neutral' ? [] : combo.split('+');
                  return (
                    <button
                      key={combo}
                      type="button"
                      onClick={() => toggleAspectCombo(combo)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${
                        isSelected
                          ? 'bg-amber-500 text-slate-950 border-amber-400 font-semibold shadow-sm'
                          : 'bg-slate-950 text-slate-300 border-slate-700 hover:border-slate-500'
                      }`}
                    >
                      {parts.length > 0 ? (
                        <span className="inline-flex items-center gap-0.5">
                          {parts.map((p, idx) => (
                            <span
                              key={`${combo}-${idx}`}
                              className={`w-2 h-2 rounded-full ${
                                isSelected ? 'ring-1 ring-slate-950/60' : ''
                              } ${ASPECT_DOT_STYLES[p] || 'bg-slate-400'}`}
                            />
                          ))}
                        </span>
                      ) : (
                        <span className="w-2 h-2 rounded-full bg-slate-500" />
                      )}
                      <span>{formatAspectComboLabel(combo)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {visibleCards.length === 0 ? (
            <div className="text-center py-16 bg-slate-900/40 rounded-2xl border border-slate-800">
              <p className="text-slate-300 font-medium">No cards match your current filters.</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                {visibleCards.map((card) => (
                  <button
                    key={card.id}
                    onClick={() => {
                      setActiveCardId(card.id);
                      setSuggestFilter('');
                      setCommentError('');
                    }}
                    className="group text-left bg-slate-900 rounded-xl border border-slate-800 hover:border-amber-400/70 overflow-hidden transition flex flex-col cursor-pointer"
                  >
                    <div className="aspect-[2.5/3.5] w-full bg-slate-950 overflow-hidden relative">
                      {card.image_url ? (
                        <img
                          src={card.image_url}
                          alt={card.name}
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center p-3 text-center text-xs text-slate-500">
                          {card.name}
                        </div>
                      )}
                      <span className="absolute top-2 right-2 px-1.5 py-0.5 text-[10px] font-bold rounded bg-slate-950/85 text-amber-400 border border-slate-700">
                        {card.set} #{card.number}
                      </span>

                      <div className="absolute top-2 left-2 flex flex-col gap-1">
                        {card.pendingSuggestions.length > 0 && (
                          <span
                            className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-sky-950/90 text-sky-300 border border-sky-500/40"
                            title="Community suggestions submitted for this card"
                          >
                            +{card.pendingSuggestions.length}{' '}
                            {card.pendingSuggestions.length === 1 ? 'suggestion' : 'suggestions'}
                          </span>
                        )}
                        {card.commentCount > 0 && (
                          <span
                            className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-emerald-950/90 text-emerald-300 border border-emerald-500/40"
                            title="Community comments"
                          >
                            💬 {card.commentCount}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="p-2.5 flex-1 flex flex-col justify-between gap-1.5">
                      <div>
                        <h2 className="text-xs sm:text-sm font-semibold text-slate-100 line-clamp-1">
                          {card.name}
                        </h2>
                        {card.subtitle && (
                          <p className="text-[11px] text-slate-400 line-clamp-1">{card.subtitle}</p>
                        )}
                      </div>

                      {card.resolvedSources.length > 0 ? (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {card.resolvedSources.slice(0, 2).map((srcId) => (
                            <span
                              key={srcId}
                              className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-amber-300/90 line-clamp-1"
                            >
                              {sourceMap[srcId]?.title || srcId}
                            </span>
                          ))}
                          {card.resolvedSources.length > 2 && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                              +{card.resolvedSources.length - 2}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-[10px] text-slate-500 italic pt-1">
                          Unassigned — click to tag
                        </span>
                      )}
                    </div>
                  </button>
                ))}
              </div>

              {visibleCount < filteredCards.length && (
                <div className="flex justify-center pt-4">
                  <button
                    onClick={() => setVisibleCount((prev) => prev + 48)}
                    className="px-6 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 font-medium text-sm border border-slate-700 cursor-pointer"
                  >
                    Load more cards ({filteredCards.length - visibleCount} remaining)
                  </button>
                </div>
              )}
            </>
          )}
        </main>
      )}

      {/* Card Details, Community Voting & Discussion Modal */}
      {activeCard && (
        <div
          onClick={() => setActiveCardId(null)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-slate-900 border border-slate-700 rounded-2xl max-w-5xl w-full max-h-[90vh] overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-12 gap-6 shadow-2xl"
          >
            {/* Card Image Column */}
            <div className="md:col-span-5 space-y-3 self-start">
              <div className="rounded-xl overflow-hidden bg-slate-950 border border-slate-800">
                {activeCard.image_url && (
                  <img
                    src={activeCard.image_url}
                    alt={activeCard.name}
                    className="w-full h-auto object-contain"
                  />
                )}
              </div>
              <p className="text-[11px] text-center text-slate-500">
                Tip: Use ← / → arrow keys to browse cards, Esc to close
              </p>
            </div>

            {/* Sources, Votes & Discussion Column */}
            <div className="md:col-span-7 flex flex-col justify-between space-y-5">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="text-xs font-semibold text-amber-400">
                      {activeCard.set} • #{activeCard.number} • {activeCard.type}
                      {activeCard.cost !== undefined && activeCard.cost !== null && activeCard.cost !== ''
                        ? ` • Cost ${activeCard.cost}`
                        : ''}
                      {activeCard.aspects?.length > 0
                        ? ` • ${activeCard.aspects.join(' / ')}`
                        : ''}
                    </span>
                    <h3 className="text-xl font-bold text-white mt-0.5">{activeCard.name}</h3>
                    {activeCard.subtitle && (
                      <p className="text-sm text-slate-400">{activeCard.subtitle}</p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleCopyCardLink}
                    title="Copy direct link to this card"
                    className="shrink-0 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium cursor-pointer transition"
                  >
                    {copiedCardLink ? '✓ Link Copied' : '🔗 Share Link'}
                  </button>
                </div>

                {activeCard.traits?.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {activeCard.traits.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => handleFilterByTrait(t)}
                        title={`Filter all ${t} cards`}
                        className="text-xs px-2 py-0.5 rounded-md bg-slate-800 hover:bg-amber-500/20 text-slate-200 hover:text-amber-300 border border-slate-700 hover:border-amber-500/40 transition cursor-pointer"
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                )}

                {/* Existing & community-voted sources */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-xs text-slate-400 uppercase tracking-wider font-semibold">
                      Appearance Sources &amp; Votes
                    </p>
                    <span className="text-[11px] text-slate-500">
                      {PROMOTE_THRESHOLD} votes = Default
                    </span>
                  </div>

                  {activeCard.candidates.length > 0 ? (
                    <div className="space-y-2">
                      {activeCard.candidates.map((item) => (
                        <div
                          key={item.sourceId}
                          className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border ${
                            item.isDefault
                              ? 'bg-amber-500/10 border-amber-500/30'
                              : 'bg-slate-950/80 border-slate-800'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-medium text-slate-100 truncate">
                                {item.title}
                              </span>
                              {item.isDefault ? (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-semibold">
                                  Default
                                </span>
                              ) : (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300">
                                  Suggestion ({item.votes}/{PROMOTE_THRESHOLD})
                                </span>
                              )}
                            </div>
                          </div>

                          <button
                            onClick={() => handleToggleVote(activeCard.id, item.sourceId)}
                            className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                              item.votedByMe
                                ? 'bg-emerald-500 text-slate-950'
                                : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
                            }`}
                          >
                            {item.votedByMe
                              ? `✓ Voted (${item.votes})`
                              : `+1 Recommend (${item.votes})`}
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 bg-slate-950 p-3 rounded-xl border border-slate-800">
                      No media sources assigned yet. Be the first to recommend one below!
                    </p>
                  )}
                </div>

                {/* Suggest a new source */}
                <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 space-y-2.5">
                  <p className="text-xs font-semibold text-slate-300">
                    Missing the exact movie, series, book, or game? Recommend it:
                  </p>
                  <input
                    type="text"
                    value={suggestFilter}
                    onChange={(e) => setSuggestFilter(e.target.value)}
                    placeholder="Start typing a title (e.g. Andor, Rogue One)..."
                    className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-400"
                  />
                  <div className="max-h-28 overflow-y-auto space-y-1 pr-1">
                    {availableToSuggest.slice(0, 20).map((src) => (
                      <div
                        key={src.id}
                        className="flex items-center justify-between gap-2 text-xs py-1 px-2 rounded hover:bg-slate-900"
                      >
                        <span className="text-slate-300 truncate">
                          {src.title} <span className="text-slate-500">({src.release_year})</span>
                        </span>
                        <button
                          onClick={() => handleToggleVote(activeCard.id, src.id)}
                          className="shrink-0 px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500 hover:text-slate-950 text-amber-300 font-medium transition cursor-pointer"
                        >
                          + Recommend
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Community Discussion Wall */}
                <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs uppercase tracking-wider font-semibold text-slate-300">
                      Community Discussion ({activeCard.comments.length})
                    </p>
                    <span className="text-[11px] text-slate-500">
                      Top helpful notes appear first
                    </span>
                  </div>

                  {activeCard.comments.length > 0 ? (
                    <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
                      {activeCard.comments.map((c) => {
                        const isOwnComment = c.voter_id === voterId;
                        return (
                          <div
                            key={c.id}
                            className={`p-2.5 rounded-lg border space-y-1.5 ${
                              c.likeCount > 0
                                ? 'bg-slate-900 border-amber-500/25'
                                : 'bg-slate-900/80 border-slate-800/90'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-semibold text-amber-300">{c.author_name}</span>
                              <div className="flex items-center gap-2">
                                <span className="text-slate-500">
                                  {formatCommentDate(c.created_at)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleToggleCommentLike(c.id)}
                                  disabled={likingCommentId === c.id}
                                  title="Mark this note as helpful"
                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-medium transition cursor-pointer ${
                                    c.likedByMe
                                      ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                                      : 'bg-slate-950 hover:bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
                                  }`}
                                >
                                  👍 Helpful{c.likeCount > 0 ? ` (${c.likeCount})` : ''}
                                </button>
                                {isOwnComment && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteComment(c.id)}
                                    disabled={deletingCommentId === c.id}
                                    title="Delete your comment"
                                    className="px-1.5 py-0.5 rounded bg-rose-950/70 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-800/60 text-[10px] font-medium transition cursor-pointer disabled:opacity-40"
                                  >
                                    {deletingCommentId === c.id ? '...' : 'Delete'}
                                  </button>
                                )}
                              </div>
                            </div>
                            <p className="text-xs text-slate-200 whitespace-pre-line break-words">
                              {c.content}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 italic">
                      No notes yet. Know which episode or comic this art comes from? Start the discussion!
                    </p>
                  )}

                  <form onSubmit={handleAddComment} className="space-y-2 pt-1">
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={nickname}
                        onChange={(e) => handleNicknameChange(e.target.value)}
                        maxLength={40}
                        placeholder="Your nickname (optional)"
                        className="sm:w-44 rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-400"
                      />
                      <input
                        type="text"
                        value={commentText}
                        onChange={(e) => setCommentText(e.target.value)}
                        maxLength={600}
                        placeholder="e.g. Appears in The Mandalorian S02E03..."
                        className="flex-1 rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-400"
                      />
                      <button
                        type="submit"
                        disabled={commentBusy || !commentText.trim()}
                        className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs transition cursor-pointer shrink-0"
                      >
                        {commentBusy ? 'Posting...' : 'Post'}
                      </button>
                    </div>
                    {commentError && <p className="text-xs text-rose-400">{commentError}</p>}
                  </form>
                </div>
              </div>

              <button
                onClick={() => setActiveCardId(null)}
                className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-sm border border-slate-700 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Privacy Policy Modal */}
      {showPrivacyModal && (
        <div
          onClick={() => setShowPrivacyModal(false)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-slate-900 border border-slate-700 rounded-2xl max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-4 shadow-2xl text-left"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <h2 className="text-lg font-bold text-amber-400">Privacy Policy</h2>
                <p className="text-xs text-slate-400">
                  SWU Media Filter — Unofficial Fan Project • Last updated: December 2026
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPrivacyModal(false)}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs cursor-pointer"
              >
                ✕ Close
              </button>
            </div>

            <div className="space-y-3 text-xs sm:text-sm text-slate-300 leading-relaxed">
              <div>
                <h3 className="font-semibold text-slate-100 mb-1">1. Overview &amp; No Accounts</h3>
                <p className="text-slate-400">
                  SWU Media Filter is a free, non-commercial community tool. You do not need to
                  create an account, and we do not ask for or store your email address, password, or
                  real name. We do not use advertising networks or third-party tracking cookies.
                </p>
              </div>

              <div>
                <h3 className="font-semibold text-slate-100 mb-1">2. Local Browser Storage</h3>
                <p className="text-slate-400">
                  To prevent duplicate voting and remember your display preferences, the site stores
                  a randomly generated anonymous ID (<code className="text-slate-300">voterId</code>)
                  and your optional nickname in your browser&apos;s{' '}
                  <code className="text-slate-300">localStorage</code>. This data stays on your
                  device until you clear it.
                </p>
              </div>

              <div>
                <h3 className="font-semibold text-slate-100 mb-1">3. Community Contributions</h3>
                <p className="text-slate-400">
                  When you submit a media source vote, post a comment, or mark a comment as helpful,
                  that content—along with your optional nickname, timestamp, and anonymous browser
                  ID—is stored in our cloud database (Supabase) so it can be displayed to other
                  visitors. You can delete your own comments anytime using the Delete button next to
                  your post.
                </p>
              </div>

              <div>
                <h3 className="font-semibold text-slate-100 mb-1">4. Hosting &amp; Card Images</h3>
                <p className="text-slate-400">
                  This website is hosted on Vercel, and card artwork images are loaded from external
                  Star Wars: Unlimited card database servers. For security and delivery purposes,
                  these infrastructure providers automatically process standard technical request logs
                  (such as IP address and browser user-agent).
                </p>
              </div>

              <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-slate-400">
                  Want to reset your local nickname and browser voting ID?
                </span>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      localStorage.removeItem(NICKNAME_KEY);
                      localStorage.removeItem(LOCAL_VOTES_KEY);
                      localStorage.removeItem(LOCAL_COMMENTS_KEY);
                      localStorage.removeItem(LOCAL_COMMENT_LIKES_KEY);
                      localStorage.removeItem('swu-voter-id');
                    } catch {
                      // Ignore storage error
                    }
                    setNickname('');
                    setShowPrivacyModal(false);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-rose-950/70 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-800/60 text-xs font-medium transition cursor-pointer"
                >
                  Clear Local Browser Data
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
{showTermsModal && (
  <div
    className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    onClick={() => setShowTermsModal(false)}
  >
    <div
      className="relative max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 text-left text-slate-300 shadow-2xl"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-3">
        <h2 className="text-xl font-bold text-amber-400">Terms of Use</h2>
        <button
          type="button"
          onClick={() => setShowTermsModal(false)}
          className="rounded-lg px-2.5 py-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
        >
          ✕
        </button>
      </div>

      <div className="space-y-4 text-sm leading-relaxed">
        <p className="text-xs text-slate-400">Last updated: December 2026</p>

        <section>
          <h3 className="font-semibold text-white">1. Unofficial Fan Project</h3>
          <p>
            SWU Media Filter is a free, non-commercial fan-made tool created for the Star Wars: Unlimited community. It is not affiliated with, endorsed, sponsored, or approved by Lucasfilm Ltd., The Walt Disney Company, Fantasy Flight Games, or Asmodee. All card names, artwork references, and related trademarks belong to their respective owners.
          </p>
        </section>

        <section>
          <h3 className="font-semibold text-white">2. Informational Purpose &amp; Data Accuracy</h3>
          <p>
            Media source tags, episode references, and story classifications are provided &ldquo;as is&rdquo; for informational and entertainment purposes only. Initial classifications include AI-assisted tags supplemented by community votes, and we make no guarantees regarding completeness or accuracy.
          </p>
        </section>

        <section>
          <h3 className="font-semibold text-white">3. Community Contributions &amp; Moderation</h3>
          <p>
            By submitting votes or comments, you agree not to post spam, offensive or unlawful content, spoilers intended to harass, or personal information. We reserve the right to remove any comments, reset manipulated votes, or restrict access at our discretion without prior notice.
          </p>
        </section>

        <section>
          <h3 className="font-semibold text-white">4. Acceptable Use</h3>
          <p>
            You may use this website for personal, non-commercial browsing and deck-building research. Automated scraping, bulk data harvesting, vote manipulation, or attempting to disrupt the database and hosting infrastructure is strictly prohibited.
          </p>
        </section>

        <section>
          <h3 className="font-semibold text-white">5. Changes &amp; Availability</h3>
          <p>
            Because this is an independent hobby project, features, data, or site availability may change or be discontinued at any time without liability. Continued use of the site constitutes acceptance of these terms.
          </p>
        </section>
      </div>

      <div className="mt-6 flex justify-end border-t border-slate-800 pt-4">
        <button
          type="button"
          onClick={() => setShowTermsModal(false)}
          className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
        >
          Close
        </button>
      </div>
    </div>
  </div>
)}
      {/* Legal Disclaimer & Privacy Footer */}
      <footer className="mt-12 py-6 px-4 border-t border-slate-800/80 text-center text-xs text-slate-500 leading-relaxed space-y-2.5">
        <p className="max-w-3xl mx-auto">
          Star Wars: Unlimited and all related characters, names, marks, emblems, and images are
          trademarks and/or copyright of Fantasy Flight Games, Lucasfilm Ltd., and/or Disney. This
          website is an unofficial, non-commercial fan project and is not affiliated with, endorsed,
          sponsored, or specifically approved by Fantasy Flight Games, Lucasfilm Ltd., or Disney.
        </p>
        <div className="flex items-center justify-center gap-3">
  <button
    type="button"
    onClick={() => setShowPrivacyModal(true)}
    className="text-slate-400 hover:text-amber-400 underline underline-offset-4 transition cursor-pointer"
  >
    Privacy Policy
  </button>
  <span className="text-slate-600">•</span>
  <button
    type="button"
    onClick={() => setShowTermsModal(true)}
    className="text-slate-400 hover:text-amber-400 underline underline-offset-4 transition cursor-pointer"
  >
    Terms of Use
  </button>
</div>
      </footer>
    </div>
  );
}