# Saathi app check for LinkedIn and Discord. It shows how the parts around one test message are built.
# It only reads. It never clicks, types or sends, uses no internet, and prints no words of your chats.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Web.Extensions

$code = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;

public static class SaathiReader
{
    // Foreground, WebView2 lookup and WM_GETOBJECT from code/app-test:app-test.ps1.
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [StructLayout(LayoutKind.Sequential)]
    struct Bounds { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Bounds rect);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr h, int index, StringBuilder name, int bytes, out int needed);

    // Fail closed on the lock screen, a secure desktop, or an unreadable session.
    static bool InFront(IntPtr window)
    {
        if (window == IntPtr.Zero || GetForegroundWindow() != window || !IsWindowVisible(window) || IsIconic(window)) return false;
        IntPtr desktop = OpenInputDesktop(0, false, 1); // DESKTOP_READOBJECTS
        if (desktop == IntPtr.Zero) return false;
        try {
            int n;
            var name = new StringBuilder(64);
            return GetUserObjectInformation(desktop, 2, name, 128, out n) && name.ToString() == "Default";
        } finally { CloseDesktop(desktop); }
    }

    static string Kind(IntPtr h)
    {
        var value = new StringBuilder(128);
        GetClassName(h, value, 128);
        return value.ToString();
    }

    static string ProcessName(IntPtr h)
    {
        uint pid;
        GetWindowThreadProcessId(h, out pid);
        try { using (var process = Process.GetProcessById((int)pid)) return process.ProcessName.ToLowerInvariant(); }
        catch { return ""; }
    }

    // Only the one visible WhatsApp WebView inside the bounds of the foreground host.
    static IntPtr Inside(IntPtr host)
    {
        Bounds frame;
        if (!GetWindowRect(host, out frame)) return IntPtr.Zero;
        IntPtr found = IntPtr.Zero;
        EnumWindows(delegate(IntPtr h, IntPtr l) {
            Bounds rect;
            if (!IsWindowVisible(h) || IsIconic(h) || Kind(h) != "Chrome_WidgetWin_1" ||
                !GetWindowRect(h, out rect) || rect.Left < frame.Left - 12 || rect.Right > frame.Right + 12 ||
                rect.Top < frame.Top - 12 || rect.Bottom > frame.Bottom + 12 ||
                ProcessName(h) != "msedgewebview2") return true;
            var title = new StringBuilder(128);
            GetWindowText(h, title, 128);
            if (!Regex.IsMatch(title.ToString().Trim(), @"^(\(\d+\)\s*)?WhatsApp$")) return true;
            if (found != IntPtr.Zero) { found = IntPtr.Zero; return false; }
            found = h;
            return true;
        }, IntPtr.Zero);
        return found;
    }

    static void Wake(IntPtr window)
    {
        EnumChildWindows(window, delegate(IntPtr h, IntPtr l) {
            if (IsWindowVisible(h) && Kind(h).StartsWith("Chrome_RenderWidgetHostHWND")) {
                IntPtr result;
                SendMessageTimeout(h, 0x3D, IntPtr.Zero, new IntPtr(-4), 2, 300, out result);
                SendMessageTimeout(h, 0x3D, IntPtr.Zero, new IntPtr(-25), 2, 300, out result);
            }
            return true;
        }, IntPtr.Zero);
    }

    // No names, tab labels, omnibox text or form contents. Only a visible, top-level
    // document is eligible. Skip embedded frames and ambiguous split views.
    static AutomationElement Page(IntPtr window)
    {
        var root = AutomationElement.FromHandle(window);
        var docs = root.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document));
        AutomationElement page = null;
        foreach (AutomationElement d in docs) {
            Rect area = d.Current.BoundingRectangle;
            if (d.Current.IsOffscreen || area.IsEmpty || area.Width <= 0 || area.Height <= 0) continue;
            var parent = TreeWalker.RawViewWalker.GetParent(d);
            while (parent != null && !Automation.Compare(parent, root) && parent.Current.ControlType != ControlType.Document)
                parent = TreeWalker.RawViewWalker.GetParent(parent);
            if (parent == null || !Automation.Compare(parent, root)) continue;
            if (page != null) return null;
            page = d;
        }
        return page;
    }

    // Chromium exposes the committed address as the document's value. Never fall
    // back to page text, a title, an address being typed or a substring match.
    static string Direct(AutomationElement page)
    {
        var address = page.GetCurrentPropertyValue(ValuePattern.ValueProperty, true) as string;
        if (String.IsNullOrEmpty(address)) return null;
        var match = Regex.Match(address, @"\Ahttps://(?:www\.)?instagram\.com/direct/t/([A-Za-z0-9_-]{1,160})/?(?:[?#].*)?\z");
        return match.Success ? "https://www.instagram.com/direct/t/" + match.Groups[1].Value + "/" : null;
    }

    static AutomationElement Structure(AutomationElement page)
    {
        // Cache only structure. Bulk-caching Name or Value would also read the composer.
        var request = new CacheRequest { TreeScope = TreeScope.Subtree, TreeFilter = Automation.RawViewCondition };
        request.Add(AutomationElement.ControlTypeProperty);
        request.Add(AutomationElement.BoundingRectangleProperty);
        request.Add(AutomationElement.IsOffscreenProperty);
        request.Add(AutomationElement.IsPasswordProperty);
        request.Add(AutomationElement.IsValuePatternAvailableProperty);
        request.Add(ValuePattern.IsReadOnlyProperty);
        request.Add(AutomationElement.IsScrollPatternAvailableProperty);
        request.Add(ScrollPattern.VerticalScrollPercentProperty);
        return page.GetUpdatedCache(request);
    }

    static bool Excluded(AutomationElement e)
    {
        var kind = e.Cached.ControlType;
        if (kind == ControlType.Edit || kind == ControlType.ComboBox || kind == ControlType.Document ||
            kind == ControlType.ToolBar || e.Cached.IsPassword) return true;
        // Chromium offers a value for every grid cell, so for a message row that says nothing about typing.
        if (kind == ControlType.DataItem || kind == ControlType.ListItem) return false;
        return (bool)e.GetCachedPropertyValue(AutomationElement.IsValuePatternAvailableProperty) &&
            !Object.Equals(e.GetCachedPropertyValue(ValuePattern.IsReadOnlyProperty, true), true);
    }

    // True when somebody can type anywhere inside this part.
    static bool HasEditor(AutomationElement node)
    {
        if (Excluded(node)) return true;
        foreach (AutomationElement child in node.CachedChildren) if (HasEditor(child)) return true;
        return false;
    }

    static bool IsList(ControlType kind) { return kind == ControlType.List || kind == ControlType.DataGrid || kind == ControlType.Table; }
    static bool IsControl(ControlType kind) { return kind == ControlType.Button || kind == ControlType.Hyperlink || kind == ControlType.Menu; }
    static string Id(AutomationElement e) { return String.Join(".", e.GetRuntimeId()); }

    // Pieces of one sentence stand next to each other in the same group: "Kal", "report", "bhej dunga".
    class Piece
    {
        public bool Label;
        public AutomationElement Parent;
        public Rect Box = Rect.Empty;
        public List<AutomationElement> Nodes = new List<AutomationElement>();
    }

    // A row containing even one editor (including an inline edit) is ineligible.
    // Collect references first. Do not ask for any names until validation is complete.
    static bool Parts(AutomationElement node, AutomationElement parent, List<Piece> parts, int depth)
    {
        if (depth > 48 || Excluded(node)) return false;
        var type = node.Cached.ControlType;
        if (IsControl(type)) return true;
        if (type == ControlType.Group) parts.Add(new Piece { Label = true, Nodes = { node } });
        if (type == ControlType.Text) {
            var last = parts.FindLast(delegate(Piece x) { return !x.Label; });
            if (last == null || last.Parent != parent) { last = new Piece { Parent = parent }; parts.Add(last); }
            last.Nodes.Add(node);
            if (!node.Cached.IsOffscreen) last.Box = Rect.Union(last.Box, node.Cached.BoundingRectangle);
        }
        foreach (AutomationElement child in node.CachedChildren)
            if (!Parts(child, node, parts, depth + 1)) return false;
        return true;
    }

    class Row
    {
        public AutomationElement Element;
        public string Role;
        // Instagram shows no rows. There, the group that is named like its own text is the message.
        public bool Bubble;
        public List<Piece> Parts = new List<Piece>();
    }

    class View
    {
        public Rect Page;
        public Rect Composer = Rect.Empty;
        // Where the messages are: right of the chat list and above the typing box.
        public Rect Pane;
        public bool WhatsApp;
        public AutomationElement List;
        public List<Row> Rows = new List<Row>();
        public bool End = true;
        public bool Ambiguous;
        double side;

        public void Start(AutomationElement tree)
        {
            Page = tree.Cached.BoundingRectangle;
            if (Page.IsEmpty || Page.Width <= 0) return;
            side = Page.Left;
            foreach (AutomationElement node in tree.CachedChildren) Scan(node, 0);
            double left = Math.Max(side, Page.Left + Page.Width * .20), right = Page.Right, bottom = Page.Bottom;
            if (!Composer.IsEmpty) {
                left = Math.Max(side, Composer.Left - Page.Width * .06);
                right = Math.Min(right, Composer.Right + Page.Width * .10);
                bottom = Composer.Top;
            }
            if (right <= left || bottom <= Page.Top) return;
            Pane = new Rect(left, Page.Top, right - left, bottom - Page.Top);
            foreach (AutomationElement node in tree.CachedChildren) Find(node, null, null, true, 0);
            if (Rows.Count == 0 && !WhatsApp && !Composer.IsEmpty)
                foreach (AutomationElement node in tree.CachedChildren) Bubbles(node, null, true, 0);
        }

        // Uses only kinds and places. The words in the typing box are never asked for.
        void Scan(AutomationElement node, int depth)
        {
            if (depth > 120) return;
            var kind = node.Cached.ControlType;
            Rect box = node.Cached.BoundingRectangle;
            if (kind == ControlType.Edit) {
                if (!box.IsEmpty && !node.Cached.IsOffscreen && box.Top > Page.Top + Page.Height * .5 && box.Right > Page.Left + Page.Width * .5 &&
                    (Composer.IsEmpty || box.Bottom > Composer.Bottom)) Composer = box;
                return;
            }
            if (IsList(kind) && SideList(box)) { side = Math.Max(side, box.Right); return; }
            foreach (AutomationElement child in node.CachedChildren) Scan(child, depth + 1);
        }

        // The list of chats on the left. It shows previews of other chats, so nothing in it is read.
        bool SideList(Rect box)
        {
            return !box.IsEmpty && box.Left < Page.Left + Page.Width * .25 && box.Right < Page.Left + Page.Width * .70;
        }

        bool Inside(Rect box)
        {
            return !box.IsEmpty && box.IntersectsWith(Pane) && box.Left + box.Width / 2 >= Pane.Left && box.Left + box.Width / 2 <= Pane.Right;
        }

        static bool AtEnd(AutomationElement node, bool end)
        {
            if (!(bool)node.GetCachedPropertyValue(AutomationElement.IsScrollPatternAvailableProperty)) return end;
            object percent = node.GetCachedPropertyValue(ScrollPattern.VerticalScrollPercentProperty, true);
            return end && !(percent is double && (double)percent >= 0 && (double)percent < 99);
        }

        static bool Scrolls(AutomationElement node)
        {
            object percent = (bool)node.GetCachedPropertyValue(AutomationElement.IsScrollPatternAvailableProperty)
                ? node.GetCachedPropertyValue(ScrollPattern.VerticalScrollPercentProperty, true) : null;
            return percent is double && (double)percent >= 0;
        }

        // The box around the messages: a list if there is one, else the nearest part that scrolls.
        void Add(Row row, AutomationElement around, bool end)
        {
            if (Rows.Count > 0 && List != around) { Ambiguous = true; return; }
            List = around;
            End &= end;
            Rows.Add(row);
        }

        void Find(AutomationElement node, AutomationElement list, AutomationElement scroller, bool end, int depth)
        {
            if (depth > 120 || Ambiguous || Excluded(node)) return;
            var kind = node.Cached.ControlType;
            Rect box = node.Cached.BoundingRectangle;
            end = AtEnd(node, end);
            if (Scrolls(node)) scroller = node;
            if (IsList(kind)) {
                if (box.IsEmpty || SideList(box)) return;
                list = node;
            }
            if (kind == ControlType.DataItem || (!WhatsApp && list != null && kind == ControlType.ListItem)) {
                if (box.IsEmpty || box.Right <= Pane.Left) return;
                if (box.Top >= Pane.Bottom) { End = false; return; }
                if (node.Cached.IsOffscreen || !box.IntersectsWith(Pane)) return;
                var row = new Row { Element = node, Role = kind == ControlType.DataItem ? "DataItem" : "ListItem" };
                if (!SaathiReader.Parts(node, null, row.Parts, 0)) return;
                row.Parts.RemoveAll(delegate(Piece x) { return !x.Label && !Inside(x.Box); });
                if (row.Parts.Exists(delegate(Piece x) { return !x.Label; })) Add(row, list ?? scroller, end);
                return; // A nested grid cell is part of this same row.
            }
            foreach (AutomationElement child in node.CachedChildren) Find(child, list, scroller, end, depth + 1);
        }

        void Bubbles(AutomationElement node, AutomationElement scroller, bool end, int depth)
        {
            var kind = node.Cached.ControlType;
            Rect box = node.Cached.BoundingRectangle;
            if (depth > 120 || Ambiguous || Excluded(node) || IsControl(kind) || (IsList(kind) && SideList(box))) return;
            end = AtEnd(node, end);
            if (Scrolls(node)) scroller = node;
            // A part with a typing box anywhere inside is only walked through. Its name is never read.
            if (kind == ControlType.Group && !node.Cached.IsOffscreen && Inside(box) && !HasEditor(node)) {
                var parts = new List<Piece>();
                if (SaathiReader.Parts(node, null, parts, 0)) {
                    parts.RemoveAll(delegate(Piece x) { return x.Label || !Inside(x.Box); });
                    if (parts.Count == 1 && Same(node, parts[0])) {
                        var row = new Row { Element = node, Role = "Row", Bubble = true };
                        row.Parts.Add(parts[0]);
                        Add(row, scroller, end);
                        return;
                    }
                }
            }
            foreach (AutomationElement child in node.CachedChildren) Bubbles(child, scroller, end, depth + 1);
        }

        // "saathi test out" inside a group with the name "saathi test out".
        static bool Same(AutomationElement group, Piece piece)
        {
            string name = Flat(group.Current.Name);
            return name.Length > 0 && name == Flat(Words(piece));
        }
        static string Flat(string s) { return Regex.Replace(s ?? "", @"[\s\u200e\u200f]+", ""); }

        // The name at the top of the open chat. Only words above the messages, never in the list on the left.
        public string Title(AutomationElement tree)
        {
            double top = List == null || List.Cached.BoundingRectangle.IsEmpty ? 0 : List.Cached.BoundingRectangle.Top - Page.Top;
            double end = Page.Top + (top > Page.Height * .04 && top < Page.Height * .25 ? top : Page.Height * .12);
            var found = new List<AutomationElement>();
            foreach (AutomationElement node in tree.CachedChildren) Heading(node, end, found, 0);
            // From top to bottom, and from left to right within a line.
            found.Sort(delegate(AutomationElement a, AutomationElement b) {
                Rect x = a.Cached.BoundingRectangle, y = b.Cached.BoundingRectangle;
                bool line = x.Top < y.Top + y.Height / 2 && y.Top < x.Top + x.Height / 2;
                return line ? x.Left.CompareTo(y.Left) : x.Top.CompareTo(y.Top);
            });
            string initials = "";
            foreach (var node in found) {
                string name = Regex.Replace(node.Current.Name ?? "", @"[\s\u200e\u200f\u202a-\u202e]+", " ").Trim();
                if (name.Length == 0 || name.Length > 100) continue;
                // "MJ" in the round picture stands before the name "Meera Joshi".
                if (name.Length <= 2 && initials.Length == 0) { initials = name; continue; }
                return name;
            }
            return initials;
        }

        void Heading(AutomationElement node, double end, List<AutomationElement> found, int depth)
        {
            Rect box = node.Cached.BoundingRectangle;
            if (depth > 120 || Excluded(node) || (IsList(node.Cached.ControlType) && SideList(box))) return;
            if (node.Cached.ControlType == ControlType.Text && !node.Cached.IsOffscreen && !box.IsEmpty && box.Height > 0 &&
                box.Top + box.Height / 2 < end && box.Left >= Pane.Left - 2 && box.Left < Pane.Left + Pane.Width * .5) { found.Add(node); return; }
            foreach (AutomationElement child in node.CachedChildren) Heading(child, end, found, depth + 1);
        }

        // Free space on both sides of the message: 1 is far right, -1 is far left.
        public double Lean(Rect box)
        {
            double left = Math.Max(0, box.Left - Pane.Left), right = Math.Max(0, Pane.Right - box.Right);
            return left + right <= 0 ? 0 : (left - right) / (left + right);
        }
    }

    static string Words(Piece piece)
    {
        var words = new List<string>();
        foreach (var node in piece.Nodes) {
            string s = (node.Current.Name ?? "").Trim().Trim('\u200e', '\u200f');
            if (s.Length > 0) words.Add(s);
        }
        return String.Join(" ", words);
    }

    static bool Current(IntPtr front, IntPtr window, AutomationElement page, string address)
    {
        return InFront(front) && IsWindowVisible(window) && !page.Current.IsOffscreen &&
            (address.Length == 0 || Direct(page) == address);
    }

    static string Read(IntPtr front, IntPtr window, bool wa)
    {
        if (window == IntPtr.Zero || !InFront(front)) return "null";
        Wake(window);
        var page = Page(window);
        if (page == null || !InFront(front)) return "null";
        string address = wa ? "" : Direct(page);
        if (address == null) return "null";
        var tree = Structure(page);
        var view = new View { WhatsApp = wa };
        view.Start(tree);
        if (view.Ambiguous) return "null";
        // The user scrolled up, or the chat is still moving after a new message.
        if (!view.End) return "\"scrolled\"";
        // A chat is open, because there is a box to type in, but no message could be read.
        if (view.Rows.Count == 0) return view.Composer.IsEmpty || !Current(front, window, page, address) ? "null" : wa ? "\"whatsapp-unread\"" : "\"instagram-unread\"";
        var rows = new List<object>();
        for (int i = Math.Max(0, view.Rows.Count - 30); i < view.Rows.Count; i++) {
            var row = view.Rows[i];
            var parts = new List<object>();
            // The only place where a message is read. The same view must still be in front.
            if (!Current(front, window, page, address)) return "null";
            foreach (var part in row.Parts) {
                var name = Words(part);
                if (name.Length == 0 || name.Length > 1500) continue;
                if (part.Label && !Regex.IsMatch(name, @"^(?:You sent:?|[\p{L}][\p{L}\p{M} .'-]{0,78}:)$", RegexOptions.IgnoreCase)) continue;
                double center = part.Label ? 0 : (part.Box.Left + part.Box.Width / 2 - view.Page.Left) / view.Page.Width;
                parts.Add(new { role = part.Label ? "Group" : "Text", text = name, center = Math.Max(0, Math.Min(1, center)), lean = part.Label ? 0 : view.Lean(part.Box) });
            }
            if (parts.Count > 0 && parts.Count <= 32)
                rows.Add(new { id = Id(row.Element), role = row.Role, editable = false, parts });
        }
        string chat = view.Title(tree);
        if (!Current(front, window, page, address)) return "null";
        return new JavaScriptSerializer().Serialize(new {
            app = wa ? "whatsapp" : "instagram", chat, address, thread = Id(page) + ":" + (view.List == null ? "" : Id(view.List)), atEnd = view.End, rows
        });
    }

    public static string Poll(string command)
    {
        bool whatsapp = command == "whatsapp" || command == "both";
        bool instagram = command == "instagram" || command == "both";
        if (!whatsapp && !instagram) return "null";
        IntPtr front = GetForegroundWindow();
        if (!InFront(front)) return "null";
        string process = ProcessName(front);
        bool wa = whatsapp && (process == "whatsapp.root" || process == "whatsapp");
        if (!wa && !(instagram && process == "chrome" && Kind(front) == "Chrome_WidgetWin_1")) return "null";
        try { return Read(front, wa ? Inside(front) : front, wa); }
        catch (ElementNotAvailableException) { return "null"; } // Tab, chat or window changed.
        catch { return wa ? "\"whatsapp\"" : "\"instagram\""; }
    }

    static string Type(AutomationElement e) { return e.Current.ControlType.ProgrammaticName.Replace("ControlType.", ""); }
    static int Percent(double value, double from, double size) { return size <= 0 ? -1 : (int)Math.Round(100 * (value - from) / size); }

    // Says only what kind of name a part has: the test message, "You", a time, or how many words. Never the words.
    static string Hint(string name)
    {
        name = Regex.Replace(name ?? "", @"\s+", " ").Trim();
        if (name.Length == 0) return "";
        if (name == "saathi test out") return "=TEST";
        if (name.IndexOf("saathi test out", StringComparison.OrdinalIgnoreCase) >= 0) return "=has TEST+" + (name.Split(' ').Length - 3) + "w";
        if (Regex.IsMatch(name, @"^You\b:?$", RegexOptions.IgnoreCase)) return "=You";
        if (Regex.IsMatch(name, @"\d{1,2}:\d{2}")) return "=time";
        return "=" + name.Split(' ').Length + "w";
    }

    static string Host(AutomationElement page)
    {
        var address = page.GetCurrentPropertyValue(ValuePattern.ValueProperty, true) as string ?? "";
        var m = Regex.Match(address, @"\A(https?://(?:www\.)?(?:linkedin|discord)\.com)(/[a-z]+)?(/[a-z]+)?");
        return m.Success ? m.Value : address.Length == 0 ? "none" : "another site";
    }

    // Prints the kinds of the parts around the test message. Never prints any text of a chat.
    public static string Check(string app)
    {
        var o = new StringBuilder();
        IntPtr front = GetForegroundWindow();
        string process = ProcessName(front);
        o.AppendLine("front " + process + ", in front " + InFront(front));
        if (app == "discord" ? process.IndexOf("discord") < 0 && process != "chrome" : process != "chrome") return o.ToString();
        Wake(front);
        var root = AutomationElement.FromHandle(front);
        var docs = root.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document));
        AutomationElement page = null;
        double best = 0;
        foreach (AutomationElement d in docs) {
            Rect r = d.Current.BoundingRectangle;
            if (d.Current.IsOffscreen || r.IsEmpty || r.Width * r.Height <= best) continue;
            best = r.Width * r.Height; page = d;
        }
        o.AppendLine("documents " + docs.Count + ", reader page " + (Page(front) != null) + ", address " + (page == null ? "" : Host(page)));
        if (page == null || (process == "chrome" && Host(page).IndexOf(app) < 0)) return o.ToString();
        Rect whole = page.Current.BoundingRectangle;
        var view = new View { WhatsApp = false };
        view.Start(Structure(page));
        o.AppendLine("typing box " + (!view.Composer.IsEmpty) + ", chat area " + Percent(view.Pane.Left, whole.Left, whole.Width) + "% to " + Percent(view.Pane.Right, whole.Left, whole.Width) + "%, rows " + view.Rows.Count + ", at end " + view.End + ", ambiguous " + view.Ambiguous);
        var lists = page.FindAll(TreeScope.Descendants, new OrCondition(
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.List),
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.DataGrid),
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Table)));
        foreach (AutomationElement e in lists) {
            Rect r = e.Current.BoundingRectangle;
            if (r.IsEmpty || e.Current.IsOffscreen) continue;
            o.AppendLine("list " + Type(e) + " " + Percent(r.Left, whole.Left, whole.Width) + "-" + Percent(r.Right, whole.Left, whole.Width) + "%");
        }
        var found = page.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.NameProperty, "saathi test out"));
        o.AppendLine("test message found " + found.Count + " times");
        int shown = 0;
        foreach (AutomationElement text in found) {
            Rect t = text.Current.BoundingRectangle;
            if (Type(text) != "Text" || t.IsEmpty || Percent(t.Left, whole.Left, whole.Width) < 20 || ++shown > 3) continue;
            o.AppendLine("- from " + Percent(t.Left, whole.Left, whole.Width) + "% to " + Percent(t.Right, whole.Left, whole.Width) + "%");
            var e = text;
            AutomationElement row = null;
            for (int i = 0; i < 40 && e != null && !Automation.Compare(e, page); i++) {
                string kind = Type(e);
                o.Append(i + ":" + kind + Hint(e.Current.Name) + " ");
                if (row == null && (kind == "ListItem" || kind == "DataItem")) row = e;
                e = TreeWalker.RawViewWalker.GetParent(e);
            }
            o.AppendLine();
            if (row == null) continue;
            o.Append("  row: ");
            foreach (AutomationElement p in row.FindAll(TreeScope.Descendants, Condition.TrueCondition)) o.Append(Type(p) + Hint(p.Current.Name) + " ");
            o.AppendLine();
        }
        return o.ToString();
    }
}
'@
Add-Type -TypeDefinition $code -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase, System.Web.Extensions

$report = New-Object System.Collections.Generic.List[string]
function Say([string]$text) { Write-Host $text; $report.Add($text) }
Write-Host ''
Write-Host 'SAATHI APP CHECK' -ForegroundColor Yellow
foreach ($app in 'LinkedIn', 'Discord') {
    Write-Host ''
    Write-Host "Now click on your $app chat and wait for 3 beeps." -ForegroundColor Cyan
    $best = ''
    $shown = ''
    $wait = [Diagnostics.Stopwatch]::StartNew()
    while ($wait.Elapsed.TotalSeconds -lt 45) {
        try { $check = [SaathiReader]::Check($app.ToLower()) } catch { $check = 'error ' + $_.Exception.GetBaseException().GetType().Name }
        $first = ($check -split "`r?`n")[0]
        if ($first -ne $shown) { Write-Host "  seen: $first" -ForegroundColor DarkGray; $shown = $first }
        if ($check.Length -ge $best.Length) { $best = $check }
        if ($check -match 'test message found [1-9]') { break }
        Start-Sleep -Milliseconds 700
    }
    1..3 | ForEach-Object { [Console]::Beep(1000, 300) }
    Write-Host "DONE with $app" -ForegroundColor Green
    Say "=== $app ==="
    Say $best.Trim()
}
Write-Host ''
Write-Host 'Finished. Select everything from SAATHI APP CHECK and paste it in the chat.' -ForegroundColor Yellow
