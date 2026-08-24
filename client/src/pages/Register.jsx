import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { User, Mail, Lock, School, GraduationCap, Calendar, UserPlus, AlertTriangle } from "lucide-react";
import SkillsEditor from "../components/SkillsEditor";

export const Register = () => {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [formData, setFormData] = useState({
    name: "",
    email: "",
    password: "",
    confirmPassword: "",
    university: "",
    branch: "",
    year: "",
  });
  const [skillsOffered, setSkillsOffered] = useState([]);
  const [skillsWanted, setSkillsWanted] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    const { name, email, password, confirmPassword, university, branch, year } = formData;

    if (!name || !email || !password || !confirmPassword) {
      setError("Please fill in all required fields");
      return;
    }

    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    if (password.length < 6) {
      setError("Password must be at least 6 characters long");
      return;
    }

    setLoading(true);

    // Prepare backend payload (convert year to number if selected)
    const payload = {
      name,
      email,
      password,
      ...(university ? { university } : {}),
      ...(branch ? { branch } : {}),
      ...(year ? { year: parseInt(year, 10) } : {}),
      ...(skillsOffered.length ? { skillsOffered } : {}),
      ...(skillsWanted.length ? { skillsWanted } : {}),
    };

    try {
      const data = await register(payload);
      if (data.success) {
        navigate("/");
      }
    } catch (err) {
      setError(
        err.response?.data?.message || 
        err.response?.data?.errors?.[0]?.message || 
        "Failed to register. Please check input parameters."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_bottom_left,_var(--tw-gradient-stops))] from-brand-950/40 via-dark-950 to-dark-950 flex flex-col justify-center items-center px-4 py-12 relative overflow-hidden">
      {/* Background blobs */}
      <div className="absolute top-[-10%] left-[-10%] w-[450px] h-[450px] bg-brand-500/10 rounded-full blur-[110px] pointer-events-none"></div>
      <div className="absolute bottom-[-10%] right-[-10%] w-[450px] h-[450px] bg-brand-600/5 rounded-full blur-[110px] pointer-events-none"></div>

      <div className="w-full max-w-xl animate-fade-in">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-brand-600 shadow-xl shadow-brand-500/20 mb-4 border border-brand-400/20">
            <span className="text-white font-extrabold text-2xl tracking-tighter">U</span>
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-white sm:text-4xl bg-gradient-to-r from-white via-dark-100 to-dark-300 bg-clip-text text-transparent">
            Join UniVerse
          </h1>
          <p className="mt-2 text-sm text-dark-400 font-medium">
            Create an account and connect with your campus community
          </p>
        </div>

        {/* Card */}
        <div className="glass-panel rounded-3xl p-8 shadow-2xl relative overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-[1px] bg-gradient-to-r from-transparent via-dark-700/50 to-transparent"></div>

          {error && (
            <div className="mb-6 p-4 bg-red-950/40 border border-red-800/50 rounded-2xl flex items-start gap-3 text-red-200 text-sm animate-fade-in">
              <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Required Section */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="form-label">Full Name *</label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-dark-500">
                    <User className="w-5 h-5" />
                  </div>
                  <input
                    type="text"
                    name="name"
                    className="form-input pl-11"
                    placeholder="Alex Mercer"
                    value={formData.name}
                    onChange={handleChange}
                    required
                  />
                </div>
              </div>

              <div>
                <label className="form-label">University Email *</label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-dark-500">
                    <Mail className="w-5 h-5" />
                  </div>
                  <input
                    type="email"
                    name="email"
                    className="form-input pl-11"
                    placeholder="alex@university.edu"
                    value={formData.email}
                    onChange={handleChange}
                    required
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="form-label">Password *</label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-dark-500">
                    <Lock className="w-5 h-5" />
                  </div>
                  <input
                    type="password"
                    name="password"
                    className="form-input pl-11"
                    placeholder="••••••••"
                    value={formData.password}
                    onChange={handleChange}
                    required
                  />
                </div>
              </div>

              <div>
                <label className="form-label">Confirm Password *</label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-dark-500">
                    <Lock className="w-5 h-5" />
                  </div>
                  <input
                    type="password"
                    name="confirmPassword"
                    className="form-input pl-11"
                    placeholder="••••••••"
                    value={formData.confirmPassword}
                    onChange={handleChange}
                    required
                  />
                </div>
              </div>
            </div>

            <div className="h-[1px] bg-dark-800/60 my-6"></div>

            {/* Optional Profile Info */}
            <h3 className="text-sm font-semibold text-brand-400 tracking-wider uppercase mb-3">
              Campus Profile Details (Optional)
            </h3>

            <div>
              <label className="form-label">University Name</label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-dark-500">
                  <School className="w-5 h-5" />
                </div>
                <input
                  type="text"
                  name="university"
                  className="form-input pl-11"
                  placeholder="State University"
                  value={formData.university}
                  onChange={handleChange}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="form-label">Branch</label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-dark-500">
                    <GraduationCap className="w-5 h-5" />
                  </div>
                  <input
                    type="text"
                    name="branch"
                    className="form-input pl-11"
                    placeholder="Computer Science"
                    value={formData.branch}
                    onChange={handleChange}
                  />
                </div>
              </div>

              <div>
                <label className="form-label">Academic Year</label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-dark-500">
                    <Calendar className="w-5 h-5" />
                  </div>
                  <select
                    name="year"
                    className="form-input pl-11 appearance-none"
                    value={formData.year}
                    onChange={handleChange}
                  >
                    <option value="" className="bg-dark-900 text-dark-400">Select year</option>
                    <option value="1" className="bg-dark-900 text-dark-100">1st Year (Freshman)</option>
                    <option value="2" className="bg-dark-900 text-dark-100">2nd Year (Sophomore)</option>
                    <option value="3" className="bg-dark-900 text-dark-100">3rd Year (Junior)</option>
                    <option value="4" className="bg-dark-900 text-dark-100">4th Year (Senior)</option>
                    <option value="5" className="bg-dark-900 text-dark-100">5th Year (Graduate/Other)</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="h-[1px] bg-dark-800/60 my-6"></div>

            {/*
              Collected at signup so the marketplace has something to match on
              from a user's first visit — an empty Skill Swap page converts
              nobody, and §10 flags low initial mentor supply as a real risk.
            */}
            <h3 className="text-sm font-semibold text-brand-400 tracking-wider uppercase mb-3">
              Skills (Optional)
            </h3>

            <SkillsEditor
              label="I can teach"
              value={skillsOffered}
              onChange={setSkillsOffered}
              placeholder="python, guitar, circuit design…"
            />

            <SkillsEditor
              label="I want to learn"
              value={skillsWanted}
              onChange={setSkillsWanted}
              placeholder="public speaking, machine learning…"
            />

            <button
              type="submit"
              className="btn-primary w-full flex items-center justify-center gap-2 mt-4"
              disabled={loading}
            >
              {loading ? (
                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
              ) : (
                <>
                  <UserPlus className="w-5 h-5" />
                  <span>Create Account</span>
                </>
              )}
            </button>
          </form>

          {/* Footer links */}
          <div className="mt-8 text-center text-sm border-t border-dark-800/60 pt-6">
            <span className="text-dark-400">Already registered? </span>
            <Link
              to="/login"
              className="text-brand-400 hover:text-brand-300 font-semibold transition-colors duration-150"
            >
              Log in instead
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Register;
