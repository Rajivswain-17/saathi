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
        return kind == ControlType.Edit || kind == ControlType.ComboBox || kind == ControlType.Document ||
            kind == ControlType.ToolBar || e.Cached.IsPassword ||
            ((bool)e.GetCachedPropertyValue(AutomationElement.IsValuePatternAvailableProperty) &&
             !Object.Equals(e.GetCachedPropertyValue(ValuePattern.IsReadOnlyProperty, true), true));
    }

    static string Id(AutomationElement e) { return String.Join(".", e.GetRuntimeId()); }

    // Build a structural view before asking for a single name. The same pass
    // marks inline edits, fields wrapped by a Group, and overlapping overlays.
    class Node
    {
        public AutomationElement Element;
        public ControlType Kind;
        public Rect Box;
        public bool HasEditor;
        public bool IsList;
        public readonly List<Node> Children = new List<Node>();
        public bool Scrolls {
            get { return (bool)Element.GetCachedPropertyValue(AutomationElement.IsScrollPatternAvailableProperty); }
        }
        public bool AtEnd {
            get {
                if (!Scrolls) return true;
                object value = Element.GetCachedPropertyValue(ScrollPattern.VerticalScrollPercentProperty, true);
                return value is double && ((double)value < 0 || (double)value >= 99.9);
            }
        }
    }

    class Row
    {
        public Node Element;
        public Node Area;
        public Rect Viewport;
        public bool End;
        public string Role;
        public readonly List<Node> Parts = new List<Node>();
        // Instagram without a row role. Only a matching Group can supply a row ID.
        public Node Bubble;
        public Node Inner;
    }

    class View
    {
        public Node Page;
        public bool WhatsApp;
        public bool Open;
        public readonly List<Row> Rows = new List<Row>();
        public readonly List<Row> Bubbles = new List<Row>();
        readonly List<Rect> editors = new List<Rect>();
        double sidebarRight;

        public View(AutomationElement tree, bool wa)
        {
            WhatsApp = wa;
            Open = !wa; // Only reached for a verified Direct thread.
            Page = new Node { Element = tree, Kind = ControlType.Document, Box = tree.Cached.BoundingRectangle };
            sidebarRight = Page.Box.Left;
            foreach (AutomationElement child in tree.CachedChildren) Inspect(child, Page, 0);
            foreach (var child in Page.Children) Find(child, null, Page);
        }

        void Inspect(AutomationElement e, Node parent, int depth)
        {
            var kind = e.Cached.ControlType;
            if (kind == ControlType.Document) return;
            var box = e.Cached.BoundingRectangle;
            bool list = kind == ControlType.List || kind == ControlType.DataGrid || kind == ControlType.Table;
            if (list && (box.IsEmpty || !box.IntersectsWith(Page.Box) || box.Right < Page.Box.Left + Page.Box.Width * .70)) {
                // Drop the entire conversation picker, including any descendants
                // which UI Automation happens to place outside the picker's bounds.
                if (!box.IsEmpty && !e.Cached.IsOffscreen && box.Left < Page.Box.Left + Page.Box.Width * .30)
                    sidebarRight = Math.Max(sidebarRight, box.Right);
                return;
            }
            if (depth > 64 || Excluded(e)) {
                parent.HasEditor = true;
                if (!box.IsEmpty && !e.Cached.IsOffscreen && box.IntersectsWith(Page.Box)) {
                    if (kind == ControlType.Edit && box.Right > Page.Box.Left + Page.Box.Width * .65) Open = true;
                    box.Inflate(10, 10);
                    editors.Add(box);
                }
                return;
            }
            var node = new Node { Element = e, Kind = kind, Box = box, IsList = list };
            foreach (AutomationElement child in e.CachedChildren) Inspect(child, node, depth + 1);
            parent.HasEditor |= node.HasEditor;
            // Reject the whole composer, even siblings preceding a nested text box.
            // A large shared chat pane can still contain independent message rows.
            if (node.HasEditor && (kind == ControlType.DataItem || kind == ControlType.ListItem ||
                (kind == ControlType.Group && (box.IsEmpty || box.Height <= Page.Box.Height * .40)))) return;
            if (kind == ControlType.Button || kind == ControlType.Hyperlink || kind == ControlType.Menu) return;
            parent.Children.Add(node);
        }

        bool NearEditor(Rect box)
        {
            foreach (var editor in editors) if (box.IntersectsWith(editor)) return true;
            return false;
        }

        Rect Viewport(Node area)
        {
            var box = Rect.Intersect(Page.Box, area.Box);
            if (box.IsEmpty || box.Right <= sidebarRight) return Rect.Empty;
            var left = Math.Max(box.Left, sidebarRight);
            return new Rect(left, box.Top, box.Right - left, box.Height);
        }

        bool Visible(Node node, Rect viewport)
        {
            var box = node.Box;
            return !node.HasEditor && !node.Element.Cached.IsOffscreen && !box.IsEmpty && box.Width > 0 && box.Height > 0 &&
                box.IntersectsWith(viewport) && !NearEditor(box) &&
                box.Left + box.Width / 2 >= Page.Box.Left + Page.Box.Width * .30;
        }

        void Parts(Node node, Row row)
        {
            if (node.HasEditor) return;
            if (node.Kind == ControlType.Text && Visible(node, row.Viewport)) row.Parts.Add(node);
            // Sender labels like "You:" can be screen-reader-only siblings.
            if (node.Kind == ControlType.Group && node.Children.Count == 0 && !NearEditor(node.Box)) row.Parts.Add(node);
            foreach (var child in node.Children) Parts(child, row);
        }

        void Find(Node node, Node list, Node scroll)
        {
            if (node.IsList) list = node;
            var area = list ?? scroll;
            bool item = node.Kind == ControlType.DataItem || (!WhatsApp && node.Kind == ControlType.ListItem);
            if (item) {
                var viewport = Viewport(area);
                if (!Visible(node, viewport)) return;
                Open = true;
                var row = new Row { Element = node, Area = area, Viewport = viewport, End = scroll.AtEnd,
                    Role = node.Kind == ControlType.DataItem ? "DataItem" : "ListItem" };
                Parts(node, row);
                if (row.Parts.Exists(p => p.Kind == ControlType.Text)) Rows.Add(row);
                return; // Never count nested grid cells separately.
            }

            // Direct can expose Text > Group > Group with no DataItem/ListItem.
            // Check both wrappers structurally here. Equality is verified later,
            // only when there are no explicit rows and after all editor checks.
            if (!WhatsApp && node.Kind == ControlType.Group && node.Children.Count == 1) {
                var inner = node.Children[0];
                if (inner.Kind == ControlType.Group && inner.Children.Count == 1 && inner.Children[0].Kind == ControlType.Text) {
                    var text = inner.Children[0];
                    var viewport = Viewport(area);
                    if (Visible(node, viewport) && Visible(inner, viewport) && Visible(text, viewport)) {
                        var row = new Row { Element = node, Area = area, Viewport = viewport, End = scroll.AtEnd,
                            Role = "Row", Bubble = node, Inner = inner };
                        row.Parts.Add(text);
                        Bubbles.Add(row);
                    }
                    return;
                }
            }
            if (node.Scrolls) scroll = node;
            foreach (var child in node.Children) Find(child, list, scroll);
        }
    }

    static string Read(IntPtr front, IntPtr window, bool wa)
    {
        if (!InFront(front)) return "null";
        if (window == IntPtr.Zero) return wa ? "\"whatsapp\"" : "null";
        Wake(window);
        var page = Page(window);
        if (page == null) return wa ? "\"whatsapp\"" : "null";
        return ReadPage(page, wa, () => InFront(front) && IsWindowVisible(window));
    }

    // No bulk name lookup. Check the foreground and the committed thread again
    // immediately before each name request and before returning any results.
    static string Name(Node node, Func<bool> current)
    {
        if (!current() || node.HasEditor || node.Element.Current.ControlType != node.Kind)
            throw new ElementNotAvailableException();
        return (node.Element.Current.Name ?? "").Trim().Trim('\u200e', '\u200f');
    }

    internal static string ReadPage(AutomationElement page, bool wa, Func<bool> foreground)
    {
        if (!foreground() || page.Current.IsOffscreen) return "null";
        string address = wa ? "" : Direct(page);
        if (address == null) return "null";
        Func<bool> current = () => foreground() && !page.Current.IsOffscreen && (wa || Direct(page) == address);
        var view = new View(Structure(page), wa);
        if (!view.Open || view.Page.Box.Width <= 0 || !current()) return "null";
        var source = view.Rows.Count > 0 ? view.Rows : view.Bubbles;
        var rows = new List<object>();
        Node area = null;
        bool atEnd = true;
        for (int i = Math.Max(0, source.Count - 60); i < source.Count; i++) {
            var row = source[i];
            if (!row.End) { atEnd = false; break; }
            var parts = new List<object>();
            bool readable = false;
            foreach (var part in row.Parts) {
                bool group = part.Kind == ControlType.Group;
                var name = Name(part, current);
                if (name.Length == 0 || name.Length > 1500) continue;
                if (group) {
                    if (Regex.IsMatch(name, @"^(?:You sent:?|[\p{L}][\p{L}\p{M} .'-]{0,78}:)$", RegexOptions.IgnoreCase))
                        parts.Add(new { role = "Group", text = name, center = 0 });
                    continue;
                }
                var box = part.Box;
                if (row.Bubble != null) {
                    // A group name alone could be a heading or a button. Both
                    // the wrapper and its visible Text must say the same thing.
                    if (Name(row.Bubble, current) == name) box = row.Bubble.Box;
                    else if (Name(row.Inner, current) == name) {
                        box = row.Inner.Box;
                        row.Element = row.Inner;
                    } else continue;
                }
                var pane = row.Viewport;
                if (pane.Width <= 0) continue;
                double center = (box.Left + box.Width / 2 - view.Page.Box.Left) / view.Page.Box.Width;
                if (center < .30 || center > 1 || Double.IsNaN(center)) continue;
                double left = Math.Max(0, box.Left - pane.Left) / pane.Width;
                double right = Math.Max(0, pane.Right - box.Right) / pane.Width;
                parts.Add(new { role = "Text", text = name, center, space = new { left, right } });
                readable = true;
            }
            if (!readable || parts.Count > 32) continue;
            if (area != null && area != row.Area) { rows.Clear(); area = null; break; }
            area = row.Area;
            rows.Add(new { id = Id(row.Element.Element), role = row.Role, editable = false, parts });
        }
        if (!current()) return "null";
        if (!atEnd) rows.Clear();
        return new JavaScriptSerializer().Serialize(new {
            app = wa ? "whatsapp" : "instagram", address, thread = Id(page) + ":" + Id((area ?? view.Page).Element), atEnd, rows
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
}
'@
Add-Type -TypeDefinition $code -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase, System.Web.Extensions
[Console]::WriteLine('{"ready":true}')
while ($null -ne ($command = [Console]::ReadLine())) {
    [Console]::WriteLine([SaathiReader]::Poll($command))
}
