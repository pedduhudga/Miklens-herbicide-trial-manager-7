import React from 'react';
import Modal from '../Modal.jsx';

export default function LargeScaleProjectModal({
  isOpen,
  onClose,
  config,
  handleSaveProject,
  projectForm,
  setProjectForm,
  theme,
}) {
  if (!isOpen) return null;
  const isProjectModalOpen = isOpen;
  const setIsProjectModalOpen = (v) => { if (!v) onClose(); };
  return (
      <Modal isOpen={isProjectModalOpen} onClose={() => setIsProjectModalOpen(false)} title={projectForm.ID ? "Edit Master Field Study" : "New Master Field Study"}>
        <form onSubmit={handleSaveProject} className="space-y-4 font-sans text-xs">
          <div>
            <label className="block text-slate-600 font-bold mb-1">Study Workspace Name</label>
            <input
              type="text"
              required
              placeholder={`e.g. 50-Acre Soy ${config?.name || 'Trial'} Master Demo`}
              value={projectForm.Name}
              onChange={e => setProjectForm(p => ({ ...p, Name: e.target.value }))}
              className={`w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 ${theme.ring}`}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-slate-600 font-bold mb-1">Target Crop</label>
              <input
                type="text"
                placeholder="e.g. Soybeans"
                value={projectForm.Crop}
                onChange={e => setProjectForm(p => ({ ...p, Crop: e.target.value }))}
                className="w-full px-3 py-2 border rounded-lg focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-600 font-bold mb-1">General Location</label>
              <input
                type="text"
                placeholder="e.g. Sector 4, Northern Farms"
                value={projectForm.Location}
                onChange={e => setProjectForm(p => ({ ...p, Location: e.target.value }))}
                className="w-full px-3 py-2 border rounded-lg focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-slate-600 font-bold mb-1">Target {config.targetLabel}s (comma separated)</label>
            <input
              type="text"
              placeholder={`e.g. Target ${config.targetLabel}s`}
              value={projectForm.TargetWeed}
              onChange={e => setProjectForm(p => ({ ...p, TargetWeed: e.target.value }))}
              className="w-full px-3 py-2 border rounded-lg focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-slate-600 font-bold mb-1">Study boundary coordinates (optional)</label>
            <textarea
              placeholder="[[lat, lon], [lat, lon]...]"
              value={projectForm.GPSBounds}
              onChange={e => setProjectForm(p => ({ ...p, GPSBounds: e.target.value }))}
              className="w-full px-3 py-2 border rounded-lg focus:outline-none h-16"
            />
          </div>
          <button
            type="submit"
            className={`w-full py-2 bg-emerald-700 text-white font-bold rounded-lg ${theme.hoverBg} transition`}
          >
            {projectForm.ID ? "Save Workspace Changes" : "Create Master Workspace"}
          </button>
        </form>
      </Modal>
  );
}
