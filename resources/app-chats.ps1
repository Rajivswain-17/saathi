# Windows PowerShell 5.1. The parent owns the polling clock and kills a stalled read.
# Only the JSON protocol goes to stdout. No transcripts, file output or network access.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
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

    // The committed address of the tab, checked before any text is read. No substring match.
    static bool WhatsAppWeb(AutomationElement page)
    {
        var address = page.GetCurrentPropertyValue(ValuePattern.ValueProperty, true) as string;
        return address != null && Regex.IsMatch(address, @"\Ahttps://web\.whatsapp\.com/(?:[?#][^\s\\]*)?\z");
    }

    static bool IsBrowser(string process) { return process == "chrome" || process == "msedge" || process == "brave"; }

    static AutomationElement Structure(AutomationElement page, bool linked = false)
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
        if (linked) {
            request.Add(AutomationElement.HasKeyboardFocusProperty);
            request.Add(AutomationElement.ClassNameProperty);
        }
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

    static bool Current(IntPtr front, IntPtr window, AutomationElement page, string address, bool web)
    {
        return InFront(front) && IsWindowVisible(window) && !page.Current.IsOffscreen &&
            (web ? WhatsAppWeb(page) : address.Length == 0 || Direct(page) == address);
    }

    // LinkedIn is scoped independently. Never run the page-wide bubble finder here.
    static string LinkedAddress(AutomationElement page)
    {
        var url = page.GetCurrentPropertyValue(ValuePattern.ValueProperty, true) as string;
        return url != null && Regex.IsMatch(url, @"\Ahttps://www\.linkedin\.com/[^\s\\]*\z") ? url : null;
    }

    class LinkedArea
    {
        public AutomationElement Root, Editor, Messages, Focus;
        public bool Window, End = true, Invalid;
        public Rect Pane;
        public List<AutomationElement> Headings = new List<AutomationElement>();
        // On the full page, the name of the person can stand just outside the part with the messages.
        public List<AutomationElement> Above = new List<AutomationElement>();
        public int Levels;
        public List<AutomationElement> Items = new List<AutomationElement>();

        static bool Visible(AutomationElement n)
        {
            Rect b = n.Cached.BoundingRectangle;
            return !n.Cached.IsOffscreen && !b.IsEmpty && b.Width > 0 && b.Height > 0;
        }

        static string Classes(AutomationElement n) { return n.Cached.ClassName ?? ""; }
        static bool Other(AutomationElement n)
        {
            return Regex.IsMatch(Classes(n), @"(?:comment|feed-shared|notification|msg-conversation-list|msg-conversations-container|search-results)", RegexOptions.IgnoreCase);
        }

        static bool Composer(AutomationElement n)
        {
            return n.Cached.ControlType == ControlType.Edit ||
                Regex.IsMatch(Classes(n), @"\bmsg-form__contenteditable\b");
        }

        // Somebody can type in this row, or it holds another window. Then nothing in it is read.
        static bool UnsafeRow(AutomationElement n)
        {
            var kind = n.Cached.ControlType;
            if (Aside(n)) return HasTyping(n);
            if (Excluded(n) || Composer(n) || kind == ControlType.Window) return true;
            foreach (AutomationElement child in n.CachedChildren) if (UnsafeRow(child)) return true;
            return false;
        }

        // Reactions, buttons on hover and shared posts stand beside the message. They are left out.
        static bool Aside(AutomationElement n)
        {
            return IsList(n.Cached.ControlType) || n.Cached.ControlType == ControlType.ToolBar || Other(n);
        }

        static bool HasTyping(AutomationElement n)
        {
            if (n.Cached.ControlType == ControlType.Edit || Composer(n)) return true;
            foreach (AutomationElement child in n.CachedChildren) if (HasTyping(child)) return true;
            return false;
        }

        // A sentence inside at least two groups, by structure alone. No labels or values.
        static bool MessageShape(AutomationElement item)
        {
            return item.Cached.ControlType == ControlType.ListItem && !UnsafeRow(item) && Sentence(item, 0);
        }
        static bool Sentence(AutomationElement n, int groups)
        {
            foreach (AutomationElement child in n.CachedChildren) {
                var kind = child.Cached.ControlType;
                if (kind == ControlType.Text && groups >= 2) return true;
                if (kind == ControlType.Group && !Aside(child) && Sentence(child, groups + 1)) return true;
            }
            return false;
        }

        public static bool HasImage(AutomationElement n)
        {
            if (n.Cached.ControlType == ControlType.Image) return true;
            foreach (AutomationElement child in n.CachedChildren) if (HasImage(child)) return true;
            return false;
        }

        // The words of a row in reading order. The name of the sender is a link, so links count as labels.
        static void Collect(AutomationElement n, AutomationElement parent, bool link, List<Piece> pieces)
        {
            var kind = n.Cached.ControlType;
            if (Aside(n) || kind == ControlType.Button || kind == ControlType.Menu) return;
            link = link || kind == ControlType.Hyperlink;
            if (kind == ControlType.Text) {
                if (!Visible(n)) return;
                var last = pieces.Count > 0 ? pieces[pieces.Count - 1] : null;
                if (last == null || last.Parent != parent || last.Label != link) { last = new Piece { Parent = parent, Label = link }; pieces.Add(last); }
                last.Nodes.Add(n);
                last.Box = Rect.Union(last.Box, n.Cached.BoundingRectangle);
                return;
            }
            foreach (AutomationElement child in n.CachedChildren) Collect(child, n, link, pieces);
        }

        // Look for a list above the editor in the same column. Ancestors outside
        // this local conversation (including the feed scroll position) do not count.
        void Inspect(AutomationElement n, int groups, bool end, Rect viewport)
        {
            if (n == Editor || Composer(n)) return;
            var kind = n.Cached.ControlType;
            if (Other(n) || kind == ControlType.Window || kind == ControlType.Document || Excluded(n)) return;
            if ((bool)n.GetCachedPropertyValue(AutomationElement.IsScrollPatternAvailableProperty)) {
                object percent = n.GetCachedPropertyValue(ScrollPattern.VerticalScrollPercentProperty, true);
                if (percent is double && (double)percent >= 0) {
                    end = end && (double)percent >= 99;
                    viewport.Intersect(n.Cached.BoundingRectangle);
                }
            }
            if (IsList(kind)) {
                if (kind != ControlType.List || !Visible(n)) return;
                Rect box = n.Cached.BoundingRectangle, input = Editor.Cached.BoundingRectangle;
                double midpoint = input.Left + input.Width / 2;
                // Above the typing box, in the same column. Comments are below their box. A list that is
                // scrolled up reaches further down than what is visible of it.
                if (box.Left > midpoint || box.Right < midpoint || box.Top >= input.Top ||
                    (end && box.Bottom > input.Top + 12) || box.Width > Root.Cached.BoundingRectangle.Width * 1.1) return;
                bool marked = Regex.IsMatch(Classes(n), @"\bmsg-s-message-list\b");
                bool measured = false;
                foreach (AutomationElement child in n.CachedChildren) if (MessageShape(child)) { measured = true; break; }
                // Without a message-specific class require groups around the list,
                // sentences inside groups, and a picture in this same list.
                bool shape = groups >= 2 && measured && HasImage(n);
                bool compose = Regex.IsMatch(Classes(Editor), @"\bmsg-form\b");
                if (!marked && !shape && !(measured && compose)) {
                    if (!Window || groups < 2) return;
                    Invalid = true; // A possible open window, but no trustworthy rows.
                }
                if (Messages != null) { Invalid = true; return; }
                Messages = n;
                End = end;
                Pane = Rect.Intersect(box, viewport);
                foreach (AutomationElement child in n.CachedChildren) {
                    Rect r = child.Cached.BoundingRectangle;
                    if (!r.IsEmpty && r.Top >= Pane.Bottom && r.Height > 0) End = false;
                    Items.Add(child);
                }
                return;
            }
            if (kind == ControlType.Text && Visible(n)) Headings.Add(n);
            int next = kind == ControlType.Group && groups >= 0 ? groups + 1 : -1;
            foreach (AutomationElement child in n.CachedChildren) Inspect(child, next, end, viewport);
        }

        static bool Clickable(ControlType kind)
        {
            return kind == ControlType.Button || kind == ControlType.RadioButton || kind == ControlType.TabItem ||
                kind == ControlType.CheckBox || kind == ControlType.Menu || kind == ControlType.MenuItem;
        }

        // Only places and kinds are used. Its words are asked for later, together with the messages.
        void LookAbove(AutomationElement n, AutomationElement skip, int depth)
        {
            var kind = n.Cached.ControlType;
            if (n == skip || depth > 40 || IsList(kind) || Clickable(kind) || Other(n) || Composer(n) || Excluded(n) || kind == ControlType.Window) return;
            if (kind == ControlType.Text) {
                Rect r = n.Cached.BoundingRectangle;
                if (Visible(n) && r.Bottom <= Pane.Top + 1 && Pane.Top - r.Top <= Math.Max(120, Pane.Height * .35) &&
                    r.Left >= Pane.Left - 2 && r.Left < Pane.Left + Pane.Width * .5 && r.Right <= Pane.Right + 2) Above.Add(n);
                return;
            }
            foreach (AutomationElement child in n.CachedChildren) LookAbove(child, skip, depth + 1);
        }

        static void FocusIn(AutomationElement n, LinkedArea area)
        {
            if (n.Cached.HasKeyboardFocus) area.Focus = n;
            if (Excluded(n) || n.Cached.ControlType == ControlType.Window) return;
            foreach (AutomationElement child in n.CachedChildren) FocusIn(child, area);
        }

        static void Find(AutomationElement n, bool full, List<AutomationElement> path, List<LinkedArea> areas)
        {
            var kind = n.Cached.ControlType;
            if (path.Count > 100 || Other(n) || IsList(kind) || kind == ControlType.ListItem) return;
            if (kind == ControlType.Edit || (kind == ControlType.Group && Regex.IsMatch(Classes(n), @"\bmsg-form__contenteditable\b"))) {
                if (n.Cached.IsPassword || !Visible(n)) return;
                int window = path.FindLastIndex(p => p.Cached.ControlType == ControlType.Window);
                if (window < 0 && !full) return;
                for (int i = window < 0 ? path.Count - 1 : window; i >= Math.Max(0, window); i--) {
                    var root = path[i];
                    if (!Visible(root) || !root.Cached.BoundingRectangle.Contains(n.Cached.BoundingRectangle.Location)) continue;
                    var area = new LinkedArea { Root = root, Editor = n, Window = window >= 0 };
                    object percent = root.GetCachedPropertyValue(ScrollPattern.VerticalScrollPercentProperty, true);
                    bool end = !(percent is double && (double)percent >= 0 && (double)percent < 99);
                    foreach (AutomationElement child in root.CachedChildren)
                        area.Inspect(child, 0, end, root.Cached.BoundingRectangle);
                    if (area.Messages == null && !(window >= 0 && Regex.IsMatch(Classes(root), "msg-overlay-conversation"))) continue;
                    foreach (AutomationElement child in root.CachedChildren) FocusIn(child, area);
                    // The nearest part around the chat that has a line above it holds the name.
                    for (int up = i - 1; !area.Window && area.Messages != null && up >= 0 && area.Above.Count == 0; up--) {
                        area.Levels++;
                        foreach (AutomationElement child in path[up].CachedChildren) area.LookAbove(child, path[up + 1], 0);
                    }
                    areas.Add(area);
                    return;
                }
                return;
            }
            if (Excluded(n)) return;
            path.Add(n);
            foreach (AutomationElement child in n.CachedChildren) Find(child, full, path, areas);
            path.RemoveAt(path.Count - 1);
        }

        // Chrome exposes the thread as Group > addressless Document > LinkedIn preload
        // Document. Never walk arbitrary documents (ads, profiles or embedded sites).
        static bool Covers(AutomationElement node, ControlType kind, Rect page)
        {
            if (node.Cached.ControlType != kind || !Visible(node)) return false;
            // Browser zoom and display scaling can round the edges differently.
            Rect box = node.Cached.BoundingRectangle;
            return Math.Abs(box.Left - page.Left) <= 2 && Math.Abs(box.Top - page.Top) <= 2 &&
                Math.Abs(box.Right - page.Right) <= 2 && Math.Abs(box.Bottom - page.Bottom) <= 2;
        }

        AutomationElement preload;
        string preloadUrl;

        static void FindThread(AutomationElement tree, List<LinkedArea> areas)
        {
            var bounds = tree.Cached.BoundingRectangle;
            foreach (AutomationElement group in tree.CachedChildren) {
                if (!Covers(group, ControlType.Group, bounds) || Other(group) || Excluded(group) || Composer(group)) continue;
                foreach (AutomationElement wrapper in group.CachedChildren) {
                    if (!Covers(wrapper, ControlType.Document, bounds) || wrapper.CachedChildren.Count != 1 ||
                        !String.IsNullOrEmpty(wrapper.GetCurrentPropertyValue(ValuePattern.ValueProperty, true) as string)) continue;
                    var inner = wrapper.CachedChildren[0];
                    if (!Covers(inner, ControlType.Document, bounds)) continue;
                    string address = LinkedAddress(inner);
                    if (address == null || !Regex.IsMatch(address, @"\Ahttps://www\.linkedin\.com/preload/(?:[?#].*)?\z")) continue;
                    var path = new List<AutomationElement>();
                    int first = areas.Count;
                    foreach (AutomationElement n in inner.CachedChildren) Find(n, true, path, areas);
                    for (int i = first; i < areas.Count; i++) {
                        var area = areas[i];
                        area.preload = inner;
                        area.preloadUrl = address;
                        if (area.Messages == null || !Regex.IsMatch(Classes(area.Messages), @"\bmsg-s-message-list\b") ||
                            !Regex.IsMatch(Classes(area.Editor), @"\bmsg-form__contenteditable\b")) area.Invalid = true;
                    }
                }
            }
        }

        public bool SameDocument()
        {
            return preload == null || (!preload.Current.IsOffscreen && LinkedAddress(preload) == preloadUrl);
        }

        public static LinkedArea Choose(AutomationElement tree, bool full, bool thread)
        {
            var areas = new List<LinkedArea>();
            var path = new List<AutomationElement>();
            foreach (AutomationElement n in tree.CachedChildren) Find(n, full, path, areas);
            if (thread) FindThread(tree, areas);
            if (areas.Count == 0) return null;
            if (areas.Count == 1) return areas[0];
            var focused = areas.FindAll(a => a.Focus != null);
            return focused.Count == 1 ? focused[0] : null;
        }

        public string Read(Func<bool> current)
        {
            string unread = "\"linkedin-unread:" + Id(Root) + "\"";
            if (Invalid || Messages == null || Pane.IsEmpty) return unread;
            if (!End) return "\"scrolled\"";
            Func<bool> safe = () => current() && (Focus == null || Focus.Current.HasKeyboardFocus) &&
                !Root.Current.IsOffscreen && !Messages.Current.IsOffscreen && !Editor.Current.IsOffscreen;
            var rows = new List<object>();
            bool readable = false;
            for (int i = Math.Max(0, Items.Count - 30); i < Items.Count; i++) {
                var item = Items[i];
                var parts = new List<object>();
                var pieces = new List<Piece>();
                if (Visible(item) && Pane.IntersectsWith(item.Cached.BoundingRectangle) &&
                    item.Cached.ControlType == ControlType.ListItem && !UnsafeRow(item) &&
                    item.CachedChildren.Count > 0) {
                    Collect(item, null, false, pieces);
                    foreach (var p in pieces) {
                        // A row that is cut off at the top may have lost its name, so it says nothing about the sender.
                        if (p.Box.IsEmpty || !Pane.IntersectsWith(p.Box) || p.Box.Top + p.Box.Height / 2 < Pane.Top) {
                            parts.Clear();
                            break;
                        }
                        if (!safe()) return "null";
                        string value = Words(p);
                        if (value.Length == 0 || value.Length > 1500) continue;
                        parts.Add(new { role = p.Label ? "Group" : "Text", text = value, center = 0, lean = 0 });
                    }
                }
                // A hidden or rejected row is a sender boundary, never a continuation.
                if (parts.Count > 32) parts.Clear();
                if (parts.Count > 0) readable = true;
                rows.Add(new { id = Id(item), role = "ListItem", editable = false, parts });
            }
            if (!readable) return unread;
            string chat = "";
            // The name is the highest line. "Active now" and the job stand below it.
            Comparison<AutomationElement> order = delegate(AutomationElement a, AutomationElement b) {
                Rect x = a.Cached.BoundingRectangle, y = b.Cached.BoundingRectangle;
                return Math.Abs(x.Top - y.Top) > 6 ? x.Top.CompareTo(y.Top) : x.Left.CompareTo(y.Left);
            };
            Headings.Sort(order);
            Above.Sort(order);
            var titles = new List<AutomationElement>(Headings);
            titles.AddRange(Above);
            foreach (var heading in titles) {
                Rect r = heading.Cached.BoundingRectangle;
                // Lines from outside were already checked for their place.
                if (!Above.Contains(heading) && (r.Bottom > Pane.Top + 1 || r.Left < Pane.Left || r.Right > Pane.Right ||
                    r.Top < Root.Cached.BoundingRectangle.Top || Pane.Top - r.Top > Math.Max(120, Root.Cached.BoundingRectangle.Height * .35))) continue;
                if (!safe()) return "null";
                string value = (heading.Current.Name ?? "").Trim();
                if (Regex.IsMatch(value, @"^[\p{L}][\p{L}\p{M} .'-]{0,78}$") &&
                    !Regex.IsMatch(value, @"^(?:active|online|offline|mobile|status|messaging|new message|today|yesterday)\b", RegexOptions.IgnoreCase)) {
                    chat = value;
                    break;
                }
            }
            if (!safe()) return "null";
            return new JavaScriptSerializer().Serialize(new {
                app = "linkedin", chat, region = Window ? "window" : "messaging",
                address = Window ? "https://www.linkedin.com/" : "https://www.linkedin.com/messaging/",
                thread = Id(Root) + ":" + Id(Messages), atEnd = true,
                look = "in " + Headings.Count + " above " + Above.Count + " up " + Levels, rows
            });
        }
    }

    public static string ReadLinkedIn(AutomationElement page, Func<bool> current)
    {
        string url = LinkedAddress(page);
        if (url == null || !current()) return "null";
        bool thread = Regex.IsMatch(url, @"\Ahttps://www\.linkedin\.com/messaging/thread/(?!new(?:[/?#]|\z))[^/?#]+/?(?:[?#].*)?\z");
        var area = LinkedArea.Choose(Structure(page, true), url.StartsWith("https://www.linkedin.com/messaging/", StringComparison.Ordinal), thread);
        Func<bool> safe = () => current() && LinkedAddress(page) == url && (area == null || area.SameDocument());
        if (!safe()) return "null";
        // An open thread with no usable layout must start the normal warning timer.
        // Keep the thread address out of the helper protocol.
        if (area == null) return thread ? "\"linkedin-unread:" + Id(page) + ":" + url.GetHashCode() + "\"" : "null";
        string result = area.Read(safe);
        return safe() ? result : "null";
    }

    // Discord Desktop, and discord.com in a browser. A channel URL is required before caching even the layout.
    static string DiscordAddress(AutomationElement page)
    {
        var url = page.GetCurrentPropertyValue(ValuePattern.ValueProperty, true) as string;
        if (url == null) return null;
        var match = Regex.Match(url, @"\Ahttps://discord\.com/channels/(?:@me|\d{1,24})/\d{1,24}(?:/\d{1,24})?/?(?:[?#].*)?\z");
        return match.Success ? url : null;
    }

    class DiscordArea
    {
        public Rect Page;
        public List<Rect> Editors = new List<Rect>();
        public List<AutomationElement> Lists = new List<AutomationElement>();
        public List<Rect> Clips = new List<Rect>();
        public List<bool> Ends = new List<bool>();

        static bool Visible(AutomationElement e)
        {
            Rect b = e.Cached.BoundingRectangle;
            return !e.Cached.IsOffscreen && !b.IsEmpty && b.Height > 0 && b.Width > 0;
        }

        static bool Preview(AutomationElement e)
        {
            return Regex.IsMatch(e.Cached.ClassName ?? "", "preview|repliedMessage|messageReply|embedWrapper|quotedMessage|searchResult", RegexOptions.IgnoreCase);
        }

        // Only geometry, roles and scroll state. Side lists and editors are leaves.
        public void Find(AutomationElement n, Rect clip, bool end, int depth)
        {
            if (depth > 90 || Preview(n)) return;
            var type = n.Cached.ControlType;
            Rect b = n.Cached.BoundingRectangle;
            if (type == ControlType.Edit) {
                if (Visible(n) && !n.Cached.IsPassword && b.Top > Page.Top + Page.Height * .5)
                    Editors.Add(b);
                return;
            }
            if (Excluded(n) || IsControl(type) || type == ControlType.ListItem) return;
            if ((bool)n.GetCachedPropertyValue(AutomationElement.IsScrollPatternAvailableProperty)) {
                object pct = n.GetCachedPropertyValue(ScrollPattern.VerticalScrollPercentProperty, true);
                if (pct is double && (double)pct >= 0) {
                    end = (double)pct >= 99;
                    clip.Intersect(b);
                }
            }
            if (IsList(type)) {
                if (type == ControlType.List && Visible(n) && b.Width >= Page.Width * .30 &&
                    b.Left < Page.Left + Page.Width * .50 && b.Right > Page.Left + Page.Width * .50) {
                    Lists.Add(n);
                    Clips.Add(clip);
                    Ends.Add(end);
                }
                return;
            }
            foreach (AutomationElement child in n.CachedChildren) Find(child, clip, end, depth + 1);
        }

        // Somebody can type in this row, as when a message is being edited. Then nothing in it is read.
        static bool Typing(AutomationElement n)
        {
            var kind = n.Cached.ControlType;
            if (kind == ControlType.Edit || kind == ControlType.ComboBox || kind == ControlType.Document || n.Cached.IsPassword) return true;
            foreach (AutomationElement child in n.CachedChildren) if (Typing(child)) return true;
            return false;
        }

        // The words of the message. The quoted message of a reply, previews, reactions and buttons are left out.
        static void Words(AutomationElement n, List<AutomationElement> found, int depth)
        {
            var kind = n.Cached.ControlType;
            if (depth > 12 || Preview(n) || IsList(kind) || kind == ControlType.ToolBar || kind == ControlType.Button || kind == ControlType.Menu) return;
            if (kind == ControlType.Text) { if (Visible(n)) found.Add(n); return; }
            foreach (AutomationElement child in n.CachedChildren) Words(child, found, depth + 1);
        }

        // The bar that appears on hover: several buttons with pictures, and their names beside them.
        static int PictureButtons(AutomationElement n)
        {
            int count = 0;
            foreach (AutomationElement child in n.CachedChildren) {
                if (child.Cached.ControlType == ControlType.Button && LinkedArea.HasImage(child)) count++;
                else count += PictureButtons(child);
            }
            return count;
        }

        // ListItem > named Group > Group > Text. The author is a button directly in the first Group.
        static object RowData(AutomationElement item, Rect pane, Func<bool> safe)
        {
            if (item.Cached.ControlType != ControlType.ListItem || Preview(item) || !Visible(item) ||
                !pane.IntersectsWith(item.Cached.BoundingRectangle) || Typing(item)) return null;
            AutomationElement outer = null, button = null;
            var fields = new List<AutomationElement>();
            bool header = false;
            foreach (AutomationElement group in item.CachedChildren) {
                if (group.Cached.ControlType != ControlType.Group || Preview(group) || !Visible(group)) continue;
                var found = new List<AutomationElement>();
                foreach (AutomationElement inner in group.CachedChildren)
                    if (inner.Cached.ControlType == ControlType.Group && PictureButtons(inner) < 2) Words(inner, found, 0);
                if (found.Count == 0) continue;
                if (outer != null) return null;
                outer = group;
                fields = found;
            }
            if (outer == null || fields.Count > 24) return null;
            // The message itself must be on screen, not only the row around it.
            Rect last = fields[fields.Count - 1].Cached.BoundingRectangle;
            if (last.Top + last.Height / 2 < pane.Top || last.Top > pane.Bottom) return null;
            foreach (AutomationElement child in outer.CachedChildren) {
                if (Preview(child)) continue;
                var kind = child.Cached.ControlType;
                if (kind == ControlType.Group && button != null) break;
                if (kind == ControlType.Text && Visible(child)) header = true;
                if (kind == ControlType.Button && Visible(child) && button == null) { button = child; header = true; }
            }
            if (!safe()) return null;
            var parts = new List<object>();
            string label = (outer.Current.Name ?? "").Trim();
            if (label.Length > 0 && label.Length <= 1500)
                parts.Add(new { role = "Group", text = label, center = 0, lean = 0 });
            int count = 0;
            foreach (AutomationElement t in fields) {
                string value = (t.Current.Name ?? "").Trim();
                if (value.Length > 1500) return null;
                if (value.Length == 0) continue;
                count++;
                parts.Add(new { role = "Text", text = value, center = 0, lean = 0 });
            }
            if (count == 0) return null;
            string author = button == null ? "" : (button.Current.Name ?? "").Trim();
            return new { id = Id(item), role = "ListItem", editable = false, parts,
                discordHeader = header, discordButton = author.Length <= 80 ? author : "" };
        }

        public string Read(string address, Func<bool> safe)
        {
            int selected = -1;
            Rect pane = Rect.Empty;
            for (int i = 0; i < Lists.Count; i++) {
                // What is visible of the list. The rest of it reaches further, also behind the typing box.
                Rect box = Rect.Intersect(Lists[i].Cached.BoundingRectangle, Clips[i]);
                if (box.IsEmpty) continue;
                foreach (Rect editor in Editors) {
                    double center = editor.Left + editor.Width / 2;
                    // The list goes on for a little behind the typing box.
                    if (center <= box.Left || center >= box.Right || editor.Top <= box.Top + box.Height / 2 ||
                        box.Bottom > editor.Bottom + 12 || editor.Top - box.Bottom > Page.Height * .20) continue;
                    if (selected >= 0) return "null";
                    selected = i;
                    pane = box;
                    pane.Intersect(new Rect(Page.Left, Page.Top, Page.Width, editor.Top - Page.Top));
                }
            }
            string channel = address.Split('?', '#')[0].TrimEnd('/');
            string unread = "\"discord-unread:" + channel.Substring(channel.LastIndexOf('/') + 1) + "\"";
            if (selected < 0) return Editors.Count == 0 ? "null" : unread;
            if (!Ends[selected]) return "\"scrolled\"";
            var list = Lists[selected];
            var items = list.CachedChildren;
            foreach (AutomationElement item in items) {
                Rect b = item.Cached.BoundingRectangle;
                if (item.Cached.ControlType == ControlType.ListItem && !b.IsEmpty && b.Height > 0 && b.Top >= pane.Bottom)
                    return "\"scrolled\"";
            }
            var rows = new List<object>();
            bool any = false;
            for (int i = Math.Max(0, items.Count - 30); i < items.Count; i++) {
                var item = items[i];
                var row = RowData(item, pane, safe);
                if (row != null) any = true;
                // Keep a gap so an invisible sender header cannot transfer authorship.
                rows.Add(row ?? new { id = Id(item), role = "ListItem", editable = false, parts = new object[0] });
            }
            if (!safe()) return "null";
            if (!any) return unread;
            // The list is called "Messages in" and the name of the person or channel.
            var title = Regex.Match((list.Current.Name ?? "").Trim(), @"^Messages in (.{1,90})$");
            return new JavaScriptSerializer().Serialize(new {
                app = "discord", chat = title.Success ? title.Groups[1].Value.Trim() : "", address = channel, thread = Id(list), atEnd = true, rows
            });
        }
    }

    public static string ReadDiscord(AutomationElement page, Func<bool> current)
    {
        string address = DiscordAddress(page);
        if (address == null || !current()) return "null";
        var tree = Structure(page, true);
        var area = new DiscordArea { Page = tree.Cached.BoundingRectangle };
        if (area.Page.IsEmpty || area.Page.Width <= 0) return "null";
        foreach (AutomationElement n in tree.CachedChildren) area.Find(n, area.Page, true, 0);
        return area.Read(address, () => current() && DiscordAddress(page) == address);
    }

    // "wa" is the desktop app. In a browser, the address of the tab decides which app it is.
    static string Read(IntPtr front, IntPtr window, bool wa, bool web, bool instagram, bool linkedin, bool discord)
    {
        if (window == IntPtr.Zero || !InFront(front)) return "null";
        Wake(window);
        var page = Page(window);
        if (page == null || !InFront(front)) return "null";
        if (!wa && linkedin && LinkedAddress(page) != null) {
            try { return ReadLinkedIn(page, () => InFront(front) && !page.Current.IsOffscreen); }
            catch (ElementNotAvailableException) { return "null"; }
            catch { return "\"linkedin\""; }
        }
        if (!wa && discord && DiscordAddress(page) != null) {
            try { return ReadDiscord(page, () => InFront(front) && !page.Current.IsOffscreen); }
            catch (ElementNotAvailableException) { return "null"; }
            catch { return "\"discord\""; }
        }
        web = !wa && web && WhatsAppWeb(page);
        if (web) {
            try { return ReadChat(front, window, page, "", true, true); }
            catch (ElementNotAvailableException) { return "null"; }
            catch { return "\"whatsapp\""; }
        }
        if (!wa && !instagram) return "null";
        string address = wa ? "" : Direct(page);
        return address == null ? "null" : ReadChat(front, window, page, address, wa, false);
    }

    static string ReadChat(IntPtr front, IntPtr window, AutomationElement page, string address, bool wa, bool web)
    {
        var tree = Structure(page);
        var view = new View { WhatsApp = wa };
        view.Start(tree);
        if (view.Ambiguous) return "null";
        // The user scrolled up, or the chat is still moving after a new message.
        if (!view.End) return "\"scrolled\"";
        // A chat is open, because there is a box to type in, but no message could be read.
        if (view.Rows.Count == 0) return view.Composer.IsEmpty || !Current(front, window, page, address, web) ? "null" : wa ? "\"whatsapp-unread\"" : "\"instagram-unread\"";
        var rows = new List<object>();
        for (int i = Math.Max(0, view.Rows.Count - 30); i < view.Rows.Count; i++) {
            var row = view.Rows[i];
            var parts = new List<object>();
            // The only place where a message is read. The same view must still be in front.
            if (!Current(front, window, page, address, web)) return "null";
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
        if (!Current(front, window, page, address, web)) return "null";
        return new JavaScriptSerializer().Serialize(new {
            app = wa ? "whatsapp" : "instagram", chat, address, thread = Id(page) + ":" + (view.List == null ? "" : Id(view.List)), atEnd = view.End, rows
        });
    }

    // Words like "whatsapp" allow what the user agreed to first: the desktop apps, and Instagram and
    // LinkedIn in Chrome. "browser-whatsapp" also allows that app in the other supported browsers.
    public static string Poll(string command)
    {
        var words = new List<string>(command.Split('+'));
        bool both = words.Contains("both");
        bool whatsapp = both || words.Contains("whatsapp"), instagram = both || words.Contains("instagram");
        bool linkedin = words.Contains("linkedin"), discord = words.Contains("discord");
        if (!whatsapp && !instagram && !linkedin && !discord) return "null";
        IntPtr front = GetForegroundWindow();
        if (!InFront(front)) return "null";
        string process = ProcessName(front);
        if (discord && process == "discord") {
            try {
                Wake(front);
                var page = Page(front);
                if (page == null || !InFront(front)) return "null";
                return ReadDiscord(page, () => InFront(front) && !page.Current.IsOffscreen);
            } catch (ElementNotAvailableException) { return "null"; }
            catch { return "\"discord\""; }
        }
        bool wa = whatsapp && (process == "whatsapp.root" || process == "whatsapp");
        bool web = whatsapp && words.Contains("browser-whatsapp");
        if (!wa) {
            if (!IsBrowser(process) || Kind(front) != "Chrome_WidgetWin_1") return "null";
            bool first = process == "chrome";
            instagram = instagram && (first || words.Contains("browser-instagram"));
            linkedin = linkedin && (first || words.Contains("browser-linkedin"));
            discord = discord && words.Contains("browser-discord");
            if (!web && !instagram && !linkedin && !discord) return "null";
        }
        try { return Read(front, wa ? Inside(front) : front, wa, web, instagram, linkedin, discord); }
        catch (ElementNotAvailableException) { return "null"; } // Tab, chat or window changed.
        catch { return wa ? "\"whatsapp\"" : instagram ? "\"instagram\"" : linkedin ? "\"linkedin\"" : "null"; }
    }
}
'@
Add-Type -TypeDefinition $code -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase, System.Web.Extensions
[Console]::WriteLine('{"ready":true}')
while ($null -ne ($command = [Console]::ReadLine())) {
    [Console]::WriteLine([SaathiReader]::Poll($command))
}
