// src/components/ai/ChatSidebar.jsx
// Memoized Conversations Sidebar with offline full-text search snippet previews.
// Isolated from token streaming updates in AIAssistant.jsx so typing & streaming stay silky smooth.

import { memo } from 'react';
import { MessageSquare, PlusCircle, Search, Trash2, X } from 'lucide-react';

const ChatSidebar = memo(function ChatSidebar({
  isSidebarOpen,
  isSidebarCollapsed,
  onCloseMobileSidebar,
  categoryName,
  sessionsCount,
  filteredSessions,
  currentSessionId,
  sidebarSearchQuery,
  onSidebarSearchChange,
  onNewChat,
  onSelectSession,
  onDeleteSession,
  onClearAll,
  modelName,
}) {
  return (
    <aside
      className={`
        ${isSidebarOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'}
        md:translate-x-0
        fixed md:relative z-40 md:z-20
        h-full bg-white text-[#0F172A] border-r border-[#E2E8F0]
        flex flex-col transition-all duration-200 ease-out shrink-0
        ${isSidebarCollapsed ? 'md:w-0 md:border-r-0 md:overflow-hidden md:opacity-0 md:pointer-events-none' : 'w-72 md:w-64 lg:w-72 md:opacity-100'}
      `}
    >
      {/* Sidebar Header + New Conversation */}
      <div className="p-3 border-b border-[#E2E8F0] space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-[#059669]/10 text-[#059669] flex items-center justify-center shrink-0">
              <MessageSquare className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-xs text-[#0F172A] truncate">
                Conversations
              </h3>
              <p className="text-[11px] text-[#64748B] truncate">
                {categoryName} • {sessionsCount} {sessionsCount === 1 ? 'session' : 'sessions'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCloseMobileSidebar}
            className="md:hidden p-1.5 text-[#64748B] hover:text-[#0F172A] rounded-lg hover:bg-[#F1F5F9]"
            title="Close sidebar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={onNewChat}
          className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-[#059669] to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white px-3 py-2.5 rounded-xl font-semibold text-xs shadow-sm hover:shadow transition-all active:scale-[0.99] cursor-pointer"
          title="Start a new chat session"
        >
          <PlusCircle className="w-4 h-4 shrink-0" />
          <span>New Conversation</span>
        </button>

        {/* Offline Full-Text Conversation Search Filter */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={sidebarSearchQuery}
            onChange={(e) => onSidebarSearchChange(e.target.value)}
            placeholder="Search titles & messages..."
            className="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-50 border border-[#E2E8F0] rounded-xl text-[#0F172A] placeholder-[#64748B] outline-none focus:bg-white focus:border-[#059669] focus:ring-2 focus:ring-[#059669]/15 transition"
          />
          {sidebarSearchQuery && (
            <button
              type="button"
              onClick={() => onSidebarSearchChange('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              title="Clear filter"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Sessions List */}
      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1 custom-scrollbar">
        {filteredSessions.map(session => {
          const isActive = currentSessionId === session.id;
          const msgCount = session.messages?.length || 0;
          return (
            <div
              key={session.id}
              className={`group relative rounded-xl transition-all flex items-center border ${
                isActive
                  ? 'bg-emerald-50/80 text-[#0F172A] border-[#059669]/30 border-l-[3px] border-l-[#059669] shadow-2xs'
                  : 'text-[#0F172A] hover:bg-slate-50 border-transparent hover:border-slate-200/80'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectSession(session.id)}
                className="flex-1 flex items-start gap-2 text-left px-2.5 py-2 text-xs min-w-0 cursor-pointer"
              >
                <MessageSquare className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${isActive ? 'text-[#059669]' : 'text-[#64748B]'}`} />
                <div className="truncate flex-1">
                  <span className={`block truncate ${isActive ? 'font-semibold text-[#0F172A]' : 'font-medium text-[#0F172A]'}`}>
                    {session.title || 'New Conversation'}
                  </span>
                  {session._matchSnippet ? (
                    <span className="block text-[10px] text-emerald-700/90 mt-0.5 truncate" title={session._matchSnippet}>
                      {session._matchSnippet}
                    </span>
                  ) : (
                    <span className="inline-flex items-center text-[10px] font-medium text-[#64748B] bg-slate-100/90 px-1.5 py-0.2 rounded-full mt-1">
                      {msgCount} {msgCount === 1 ? 'msg' : 'msgs'}
                    </span>
                  )}
                </div>
              </button>

              <button
                type="button"
                onClick={(e) => onDeleteSession(e, session.id)}
                title="Delete session"
                className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1.5 mr-1.5 text-[#64748B] hover:text-red-600 hover:bg-red-50 rounded-md transition-all shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}

        {filteredSessions.length === 0 && (
          <div className="text-center py-8 px-3 mx-1 my-2 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 text-xs text-[#64748B]">
            <div className="w-9 h-9 rounded-full bg-white border border-slate-200 shadow-2xs flex items-center justify-center mx-auto mb-2">
              <MessageSquare className="w-4 h-4 text-slate-400" />
            </div>
            <p className="leading-relaxed">
              {sidebarSearchQuery
                ? `No sessions match "${sidebarSearchQuery}"`
                : `No previous conversations in ${categoryName}.`}
            </p>
          </div>
        )}
      </div>

      {/* Sidebar Footer */}
      <div className="p-2.5 border-t border-[#E2E8F0] bg-slate-50/80 flex flex-col gap-2 shrink-0">
        {sessionsCount > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            className="w-full flex items-center justify-center gap-1.5 text-xs text-[#64748B] hover:text-red-600 transition-colors py-1.5 rounded-xl hover:bg-red-50 cursor-pointer font-medium"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear All Sessions</span>
          </button>
        )}
        <div className="flex items-center justify-center gap-1.5 text-[10px] text-[#64748B] font-mono truncate bg-white border border-slate-200/90 rounded-full px-2.5 py-1 shadow-2xs">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
          <span className="truncate">{modelName}</span>
        </div>
      </div>
    </aside>
  );
});

export default ChatSidebar;
