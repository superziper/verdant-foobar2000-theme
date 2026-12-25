#include "stdafx.h"

#include <algorithm>
#include <cmath>
#include <vector>
#include <xmmintrin.h>

// ----------------------------------------------------------------------------------------
// The equalizer DSP. The panel owns every decision (bands, presets, preamp) and writes the
// result to verdant-eq.txt in the profile; the menu command below reads it and puts this
// DSP into foobar2000's playback chain with those settings, or takes it out.
//
//     on=1
//     preamp=-4.5
//     band=peak,1000,6,1.41          type, Hz, dB, Q
//     band=lowshelf,100,3,0.707
//
// The same text is the DSP preset, so foobar2000 saves it with the chain and the sound is
// back after a restart without the panel doing anything.
// ----------------------------------------------------------------------------------------

namespace {

constexpr GUID guid_dsp_eq = { 0x7b0b9c2e,0x4a51,0x4f0e,{0x9d,0x37,0x2c,0x61,0xf4,0x8a,0x15,0xb3} };
constexpr GUID guid_cmd_apply = { 0x3c9d7e14,0x8f26,0x4b7a,{0xa5,0x0c,0x91,0x6e,0x2d,0x44,0xc8,0x70} };

constexpr double k_pi = 3.14159265358979323846;
constexpr double k_ceiling = 0.989;        // -0.1 dBFS
constexpr double k_hold_sec = 0.03;        // longer than half a cycle of the deepest bass, so the
constexpr double k_release_sec = 0.1;      // limiter stays still on a steady tone, then recovers
constexpr double k_fade_sec = 0.02;        // old settings to new, so a slider move never clicks
constexpr size_t k_max_bands = 64;
constexpr double k_live_edit_hold = 60.0;  // seconds of low latency after the last command

enum class band_type { peak, low_shelf, high_shelf, low_pass, high_pass, notch };

struct band { band_type type; double freq, gain, q; };

struct settings {
    bool on = false;
    double preamp = 0;                     // dB
    std::vector<band> bands;
};

double clamped(double v, double lo, double hi, double fallback) {
    return std::isfinite(v) ? std::clamp(v, lo, hi) : fallback;
}

// pfc::string_to_float rather than atof: the file always uses a dot, the user's locale may not.
double number(const std::string& s) { return pfc::string_to_float(s.c_str()); }

bool parse_type(const std::string& s, band_type& out) {
    if (s == "peak") out = band_type::peak;
    else if (s == "lowshelf") out = band_type::low_shelf;
    else if (s == "highshelf") out = band_type::high_shelf;
    else if (s == "lowpass") out = band_type::low_pass;
    else if (s == "highpass") out = band_type::high_pass;
    else if (s == "notch") out = band_type::notch;
    else return false;
    return true;
}

settings parse(const std::string& text) {
    settings s;
    size_t at = 0;
    while (at < text.size()) {
        size_t end = text.find('\n', at);
        if (end == std::string::npos) end = text.size();
        std::string line = text.substr(at, end - at);
        at = end + 1;
        while (!line.empty() && (line.back() == '\r' || line.back() == ' ')) line.pop_back();
        const size_t eq = line.find('=');
        if (eq == std::string::npos) continue;
        const std::string key = line.substr(0, eq), val = line.substr(eq + 1);
        if (key == "on") s.on = val == "1";
        else if (key == "preamp") s.preamp = clamped(number(val), -40, 20, 0);
        else if (key == "band" && s.bands.size() < k_max_bands) {
            std::string f[4];
            size_t p = 0;
            for (int i = 0; i < 4; ++i) {
                const size_t c = val.find(',', p);
                f[i] = val.substr(p, c == std::string::npos ? std::string::npos : c - p);
                if (c == std::string::npos) break;
                p = c + 1;
            }
            band b;
            if (!parse_type(f[0], b.type)) continue;
            b.freq = clamped(number(f[1]), 10, 24000, 1000);
            b.gain = clamped(number(f[2]), -30, 30, 0);
            b.q = clamped(number(f[3]), 0.1, 30, 1.0);
            s.bands.push_back(b);
        }
    }
    return s;
}

// ---- filters -----------------------------------------------------------------------------

struct biquad { double b0, b1, b2, a1, a2; };

// Robert Bristow-Johnson's cookbook formulae.
biquad design(const band& b, double rate) {
    const double w = 2 * k_pi * b.freq / rate;
    const double cw = std::cos(w), alpha = std::sin(w) / (2 * b.q);
    const double A = std::pow(10.0, b.gain / 40);
    const double sq = 2 * std::sqrt(A) * alpha;
    double b0, b1, b2, a0, a1, a2;
    switch (b.type) {
    case band_type::peak:
        b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A;
        a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A;
        break;
    case band_type::low_shelf:
        b0 = A * ((A + 1) - (A - 1) * cw + sq);
        b1 = 2 * A * ((A - 1) - (A + 1) * cw);
        b2 = A * ((A + 1) - (A - 1) * cw - sq);
        a0 = (A + 1) + (A - 1) * cw + sq;
        a1 = -2 * ((A - 1) + (A + 1) * cw);
        a2 = (A + 1) + (A - 1) * cw - sq;
        break;
    case band_type::high_shelf:
        b0 = A * ((A + 1) + (A - 1) * cw + sq);
        b1 = -2 * A * ((A - 1) + (A + 1) * cw);
        b2 = A * ((A + 1) + (A - 1) * cw - sq);
        a0 = (A + 1) - (A - 1) * cw + sq;
        a1 = 2 * ((A - 1) - (A + 1) * cw);
        a2 = (A + 1) - (A - 1) * cw - sq;
        break;
    case band_type::low_pass:
        b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2;
        a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
        break;
    case band_type::high_pass:
        b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2;
        a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
        break;
    default: // notch
        b0 = 1; b1 = -2 * cw; b2 = 1;
        a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
        break;
    }
    return { b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0 };
}

struct state { double z1 = 0, z2 = 0; };

// One complete setting: preamp, filters and their per-channel memory.
struct bank {
    double gain = 1;
    bool neutral = true;                   // changes nothing, so it must not limit either
    std::vector<biquad> filters;
    std::vector<state> states;             // filters.size() per channel

    void build(const settings& s, double rate, unsigned channels) {
        gain = std::pow(10.0, s.preamp / 20);
        neutral = s.preamp == 0;
        filters.clear();
        for (const band& b : s.bands) {
            // One filter per band, flat ones too (a flat one passes samples through exactly), so a
            // filter's memory always belongs to the same band from one setting to the next.
            const bool gained = b.type == band_type::peak || b.type == band_type::low_shelf || b.type == band_type::high_shelf;
            // Above Nyquist there is nothing to shape, and the maths turns unstable.
            if (b.freq >= rate * 0.49) { filters.push_back({ 1, 0, 0, 0, 0 }); continue; }
            filters.push_back(design(b, rate));
            if (!gained || std::fabs(b.gain) >= 0.01) neutral = false;
        }
        states.assign(filters.size() * channels, state());
    }

    double run(double x, unsigned ch) {
        x *= gain;
        state* z = states.data() + ch * filters.size();
        for (size_t i = 0; i < filters.size(); ++i) {   // transposed direct form II
            const biquad& f = filters[i];
            const double y = f.b0 * x + z[i].z1;
            z[i].z1 = f.b1 * x - f.a1 * y + z[i].z2;
            z[i].z2 = f.b2 * x - f.a2 * y;
            x = y;
        }
        return x;
    }
};

// ---- the DSP -------------------------------------------------------------------------------

std::string preset_text(const dsp_preset& p) {
    return std::string(static_cast<const char*>(p.get_data()), p.get_data_size());
}

void make_preset(const std::string& text, dsp_preset& out) {
    out.set_owner(guid_dsp_eq);
    out.set_data(text.data(), text.size());
}

class eq_dsp : public dsp_impl_base_t<dsp_v3> {
public:
    explicit eq_dsp(const dsp_preset& p) : m_settings(parse(preset_text(p))) {}

    static GUID g_get_guid() { return guid_dsp_eq; }
    static void g_get_name(pfc::string_base& out) { out = "Verdant equalizer"; }
    static bool g_get_default_preset(dsp_preset& out) { make_preset("on=1\n", out); return true; }
    static bool g_have_config_popup() { return false; }
    static void g_show_config_popup(const dsp_preset&, fb2k::hwnd_t, dsp_preset_edit_callback&) {}

    bool apply_preset(const dsp_preset& p) override {
        if (p.get_owner() != guid_dsp_eq) return false;
        m_settings = parse(preset_text(p));
        m_changed = true;
        return true;
    }

    bool on_chunk(audio_chunk* chunk, abort_callback&) override {
        const unsigned rate = chunk->get_srate(), channels = chunk->get_channels();
        const size_t count = chunk->get_sample_count();
        if (!rate || !channels) return true;

        // Filter tails fading into silence reach denormal numbers, which are many times slower.
        const unsigned csr = _mm_getcsr();
        _mm_setcsr(csr | 0x8040);          // flush to zero, denormals are zero

        if (rate != m_rate || channels != m_channels) {
            m_rate = rate;
            m_channels = channels;
            m_now.build(m_settings, rate, channels);
            m_fade_left = 0;
            m_envelope = 1;
            m_hold_left = 0;
            m_changed = false;
        } else if (m_changed && !m_fade_left) {   // one fade at a time, or the output jumps
            // The old bank keeps running with its own history while the new one fades in.
            m_old = m_now;
            m_now.build(m_settings, rate, channels);
            // Same filter count means the history still belongs to the same bands.
            if (m_now.states.size() == m_old.states.size()) m_now.states = m_old.states;
            m_fade_len = m_fade_left = static_cast<size_t>(rate * k_fade_sec) + 1;
            m_changed = false;
        }

        const double release = std::exp(-1.0 / (rate * k_release_sec));
        const size_t hold = static_cast<size_t>(rate * k_hold_sec);
        audio_sample* data = chunk->get_data();
        std::vector<double>& frame = m_frame;
        frame.resize(channels);

        for (size_t n = 0; n < count; ++n, data += channels) {
            double peak = 0;
            const double mix = m_fade_left ? 0.5 - 0.5 * std::cos(k_pi * m_fade_left / m_fade_len) : 0;
            for (unsigned c = 0; c < channels; ++c) {
                // one bad sample would otherwise live on in the filters' memory for good
                const double x = std::isfinite(data[c]) ? data[c] : 0;
                double y = m_now.run(x, c);
                if (m_fade_left) y += (m_old.run(x, c) - y) * mix;
                frame[c] = y;
                peak = (std::max)(peak, std::fabs(y));
            }
            if (m_fade_left) --m_fade_left;

            // Limiter: down at once, hold, back up gently, all channels together.
            const bool idle = m_now.neutral && !m_fade_left;
            const double wanted = !idle && peak > k_ceiling ? k_ceiling / peak : 1.0;
            if (wanted < 1.0 && wanted <= m_envelope * 1.001) {
                m_envelope = (std::min)(wanted, m_envelope);
                m_hold_left = hold;
            } else if (m_hold_left) {
                --m_hold_left;
                m_envelope = (std::min)(wanted, m_envelope);
            } else if (m_envelope < 1.0) {
                m_envelope = wanted + (m_envelope - wanted) * release;
                if (m_envelope > 0.999999) m_envelope = 1;
            }
            for (unsigned c = 0; c < channels; ++c)
                data[c] = static_cast<audio_sample>(frame[c] * m_envelope);
        }
        _mm_setcsr(csr);
        return true;
    }

    void flush() override {
        std::fill(m_now.states.begin(), m_now.states.end(), state());
        m_fade_left = 0;
        m_envelope = 1;
        m_hold_left = 0;
    }
    void on_endoftrack(abort_callback&) override {}
    void on_endofplayback(abort_callback&) override {}
    double get_latency() override { return 0; }
    bool need_track_change_mark() override { return false; }

private:
    settings m_settings;
    bank m_now, m_old;
    std::vector<double> m_frame;
    unsigned m_rate = 0, m_channels = 0;
    size_t m_fade_left = 0, m_fade_len = 1, m_hold_left = 0;
    double m_envelope = 1;
    bool m_changed = false;
};
dsp_factory_t<eq_dsp> g_eq_dsp;

// ---- applying the panel's settings ---------------------------------------------------------

std::string read_settings_file() {
    std::string out;
    try {
        const auto path = core_api::pathInProfile("verdant-eq.txt");
        file::ptr f;
        filesystem::g_open_read(f, path.c_str(), fb2k::noAbort);
        pfc::string8 text;
        f->read_string_raw(text, fb2k::noAbort);
        out = text.c_str();
        if (out.rfind("\xEF\xBB\xBF", 0) == 0) out.erase(0, 3);
    } catch (const std::exception& e) {
        console::print("Verdant equalizer: could not read its settings, ", e.what());
    }
    return out;
}

// While this is held foobar2000 keeps its output buffer short, so a slider is heard as it moves.
// Released a minute after the last command. Main thread only, like the command that takes it.
void hold_live_edit() {
    static service_ptr scope;
    static unsigned generation = 0;
    dsp_config_manager_v3::ptr mgr;
    if (!dsp_config_manager_v3::tryGet(mgr)) return;   // older than 2.25: still works, just later
    if (scope.is_empty()) scope = mgr->acquire_live_edit_scope();
    const unsigned mine = ++generation;
    fb2k::callLater(k_live_edit_hold, [mine] { if (mine == generation) scope.release(); });
}

void apply() {
    const std::string text = read_settings_file();
    if (text.empty()) return;
    const bool on = parse(text).on;
    // Also when off: the panel runs this on opening the equalizer, so the first change is quick.
    hold_live_edit();

    auto mgr = dsp_config_manager::get();
    dsp_chain_config_impl chain;
    mgr->get_core_settings(chain);

    // Only our own entry is touched; whatever else the user has in the chain stays put.
    size_t at = chain.get_count();
    for (size_t i = 0; i < chain.get_count(); ++i)
        if (chain.get_item(i).get_owner() == guid_dsp_eq) { at = i; break; }
    const bool present = at < chain.get_count();

    dsp_preset_impl preset;
    make_preset(text, preset);
    if (on) {
        if (present) chain.replace_item(preset, at);
        else chain.add_item(preset);
    } else {
        if (!present) return;
        chain.remove_item(at);
    }
    mgr->set_core_settings(chain);
}

class menu : public mainmenu_commands {
public:
    t_uint32 get_command_count() override { return 1; }
    GUID get_command(t_uint32) override { return guid_cmd_apply; }
    // The panel finds the command by this name; see theme/verdant/data/eq.js.
    void get_name(t_uint32, pfc::string_base& out) override { out = "Apply Verdant equalizer"; }
    bool get_description(t_uint32, pfc::string_base& out) override {
        out = "Reload the equalizer settings saved by the Verdant panel";
        return true;
    }
    GUID get_parent() override { return mainmenu_groups::playback; }
    void execute(t_uint32, service_ptr_t<service_base>) override { apply(); }
};
mainmenu_commands_factory_t<menu> g_menu;

} // namespace
