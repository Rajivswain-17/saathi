$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, UIAutomationProvider, WindowsBase, System.Web.Extensions, System.Windows.Forms
$fixture = @'
// A hidden, never-activated fixture handle. Only the synthetic fragment below is addressable by the test reader.
class TestNode : IRawElementProviderFragmentRoot, IValueProvider, IScrollProvider
{
    public static IntPtr Handle;
    public static bool Typed, Private, Title;
    public static string Location = "https://www.linkedin.com/mynetwork/grow";
    public static TestNode Root;
    public string Label;
    public Rect Rect;
    public ControlType Type;
    public TestNode Parent;
    public List<TestNode> Children = new List<TestNode>();
    public int Id;
    public double Percent = -1;
    static int next;
    public TestNode(ControlType type, string label, double x, double y, double w, double h, params TestNode[] children) {
        Type=type; Label=label; Rect=new Rect(x,y,w,h); Id=++next;
        foreach (var c in children) { Children.Add(c); c.Parent=this; }
    }

    static TestNode Group(double x, double y, double w, double h, params TestNode[] children) {
        return new TestNode(ControlType.Group, "", x,y,w,h,children);
    }
    public string Css="";
    public bool Focus;
    static TestNode Row(double x, double y, string body, string author="") {
        var text=new TestNode(ControlType.Text,body,x+5,y+25,205,20);
        var content=Group(x,y,220,48,Group(x,y,220,48,Group(x,y,220,48,text)));
        var heading=author=="" ? Group(x,y,220,22) : Group(x,y,220,22,
            Group(x,y,80,22,new TestNode(ControlType.Text,author,x,y,80,22)),
            Group(x+90,y,80,22,new TestNode(ControlType.Text,"10:30 AM",x+90,y,80,22)));
        return new TestNode(ControlType.ListItem,"",x,y,240,50,heading,content,
            new TestNode(ControlType.Image,"",x+220,y,20,20));
    }
    static TestNode Chat(double x, string layout, bool full, bool other, bool focus) {
        var input=new TestNode(ControlType.Edit,"typed",x,620,250,60,Row(x,625,"typed"));
        input.Focus=focus;
        var first=Row(x,200,other?"private":"I will share the report",other?"private":"Nila");
        var second=Row(x,270,other?"private":"I will call you tomorrow");
        var inline=Row(x,350,"typed");
        inline.Children.Add(new TestNode(ControlType.Edit,"typed",x,350,200,40){Parent=inline});
        var list=new TestNode(ControlType.List,"",x,150,270,430,first,second,inline);
        if (layout=="empty") list.Children.Clear();
        if (full) list.Css="msg-s-message-list";
        if (layout.StartsWith("nested")) {
            list.Css="msg-s-message-list-content";
            input.Css="msg-form__contenteditable";
            if(layout=="nestedUnmarked") list.Css="unrelated";
        }
        TestNode area=list;
        for(int i=0;i<4;i++) area=Group(x,150,270,430,area);
        area.Percent=layout=="scroll" || layout=="nestedScroll" ? 20 : layout.StartsWith("nested") ? 99.65 : 100;
        var title=new TestNode(ControlType.Text,other?"private":"Priya",x+15,110,130,25);
        return new TestNode(full?ControlType.Group:ControlType.Window,"",x,100,280,600,title,area,input);
    }
    public static void Fixture(string layout) {
        Location=layout=="wrong"?"https://www.linkedin.com.example.com/messaging/":
            layout=="full" || layout=="missing" || layout.StartsWith("nested") ?
            "https://www.linkedin.com/messaging/thread/42/":"https://www.linkedin.com/mynetwork/grow";
        if(layout=="nestedFeed") Location="https://www.linkedin.com/feed/";
        if(layout=="new") Location="https://www.linkedin.com/messaging/thread/new/";
        var list=new TestNode(ControlType.List,"left",0,120,210,500,Row(0,150,"left"));
        var comments=Group(240,100,300,600,
            new TestNode(ControlType.List,"private",240,140,270,380,Row(240,200,"private")),
            new TestNode(ControlType.Edit,"typed",240,570,250,40));
        var page=new TestNode(ControlType.Document,"title",0,0,1000,800,list,comments);
        // A comment dialog can also contain a list and an editor.
        var dialog=Chat(345,"window",false,true,false);
        dialog.Css="comments-comments-list";
        dialog.Parent=page;
        page.Children.Add(dialog);
        page.Percent=15;
        for(int i=0;i<3;i++) page.Children.Add(new TestNode(ControlType.Document,"private",0,0,20,20){ Parent=page });
        for(int i=0;i<6;i++) page.Children.Add(new TestNode(ControlType.List,"private",10,10,100,60){ Parent=page });
        if(layout.StartsWith("nested")) {
            var chat=Chat(690,layout,true,false,false);
            if(layout=="nestedTitle") {
                // The name stands beside the chat part, below a row of filter buttons.
                chat.Children.RemoveAt(0);
                chat=Group(690,60,280,640,
                    Group(690,60,280,30,new TestNode(ControlType.Button,"",695,62,60,24,new TestNode(ControlType.Text,"private",700,64,50,20))),
                    Group(690,96,280,40,new TestNode(ControlType.Hyperlink,"",705,98,130,20,new TestNode(ControlType.Text,"Priya",705,98,130,18)),
                        new TestNode(ControlType.Text,"Sales at Example",705,120,130,14)), chat);
            }
            var inner=new TestNode(ControlType.Document,"title",0,0,1000,800,list,chat);
            inner.Url=layout=="nestedForeign"?"https://www.linkedin.com.example.com/preload/":
                layout=="nestedWrong"?"https://www.linkedin.com/feed/":"https://www.linkedin.com/preload/?view=1";
            var wrapper=new TestNode(ControlType.Document,"title",0,0,1000,800,inner){Url=""};
            if(layout=="nestedAside") wrapper.Rect=new Rect(0,0,300,200);
            if(layout=="nestedZoom") { wrapper.Rect=new Rect(1,0,999,799); inner.Rect=new Rect(1,1,998,799); }
            page=new TestNode(ControlType.Document,"title",0,0,1000,800,Group(0,0,1000,800,wrapper));
        } else if(layout!="feed" && layout!="missing" && layout!="new") {
            bool two=layout=="two" || layout=="unclear";
            if(two) {
                var other=Chat(350,layout,false,true,false);
                other.Parent=page; page.Children.Add(other);
            }
            var chat=Chat(690,layout,layout=="full" || layout=="profile",false,layout=="two");
            chat.Parent=page; page.Children.Add(chat);
        }
        Root=new TestNode(ControlType.Window,"title",0,0,1000,800,page);
    }
    public object GetPropertyValue(int id) {
        if (id == AutomationElement.ControlTypeProperty.Id) return Type.Id;
        if (id == AutomationElement.ClassNameProperty.Id) return Css;
        if (id == AutomationElement.HasKeyboardFocusProperty.Id) return Focus;
        if (id == AutomationElement.NameProperty.Id) {
            if (Label=="typed") Typed=true;
            if (Label=="title") Title=true;
            if (Label=="left" || Label=="private" || Location.Contains("example.com")) Private=true;
            return Label;
        }
        if (id == AutomationElement.IsOffscreenProperty.Id || id==AutomationElement.IsPasswordProperty.Id) return false;
        if (id == AutomationElement.IsControlElementProperty.Id || id == AutomationElement.IsContentElementProperty.Id || id == AutomationElement.IsEnabledProperty.Id) return true;
        return null;
    }
    public object GetPatternProvider(int id) {
        if (id==ScrollPattern.Pattern.Id && Percent>=0) return this;
        return id==ValuePattern.Pattern.Id && (Type==ControlType.Document || Type==ControlType.Edit) ? this : null;
    }
    public bool HorizontallyScrollable { get {return false;} }
    public bool VerticallyScrollable { get {return true;} }
    public double HorizontalScrollPercent { get {return -1;} }
    public double VerticalScrollPercent { get {return Percent;} }
    public double HorizontalViewSize { get {return 100;} }
    public double VerticalViewSize { get {return 25;} }
    public void Scroll(ScrollAmount h, ScrollAmount v) { throw new Exception("no scrolling"); }
    public void SetScrollPercent(double x, double y) { throw new Exception("no scrolling"); }
    public string Url;
    public bool IsReadOnly { get { return Type==ControlType.Document; } }
    public string Value { get {
        if (Type==ControlType.Edit) Typed=true;
        if (Label=="private") Private=true;
        return Type==ControlType.Document ? (Url ?? Location) : "typed";
    } }
    public void SetValue(string s) { throw new Exception("no input"); }
    public ProviderOptions ProviderOptions { get { return ProviderOptions.ServerSideProvider; } }
    public IRawElementProviderSimple HostRawElementProvider { get { return Parent==null ? AutomationInteropProvider.HostProviderFromHandle(Handle) : null; } }
    public IRawElementProviderFragment Navigate(NavigateDirection d) {
        if (d==NavigateDirection.Parent) return Parent;
        if (d==NavigateDirection.FirstChild && Children.Count>0) return Children[0];
        if (d==NavigateDirection.LastChild && Children.Count>0) return Children[Children.Count-1];
        if (Parent!=null) {
            int n=Parent.Children.IndexOf(this);
            if (d==NavigateDirection.NextSibling && n+1<Parent.Children.Count) return Parent.Children[n+1];
            if (d==NavigateDirection.PreviousSibling && n>0) return Parent.Children[n-1];
        }
        return null;
    }
    public int[] GetRuntimeId() { return Parent==null ? null : new int[] {AutomationInteropProvider.AppendRuntimeId,Id}; }
    public Rect BoundingRectangle { get { return Rect; } }
    public IRawElementProviderSimple[] GetEmbeddedFragmentRoots() { return null; }
    public void SetFocus() { throw new Exception("no focus"); }
    public IRawElementProviderFragmentRoot FragmentRoot { get { return Root; } }
    public IRawElementProviderFragment ElementProviderFromPoint(double x, double y) {return null;}
    public IRawElementProviderFragment GetFocus() {return null;}
}

class FixtureHandle : System.Windows.Forms.NativeWindow
{
    protected override void WndProc(ref System.Windows.Forms.Message m) {
        if (m.Msg == 0x3D && m.LParam.ToInt64() == AutomationInteropProvider.RootObjectId) {
            m.Result=AutomationInteropProvider.ReturnRawElementProvider(m.HWnd, m.WParam, m.LParam,TestNode.Root);
        } else base.WndProc(ref m);
    }
    public void Start() {
        var p=new System.Windows.Forms.CreateParams();
        p.Style=unchecked((int)0x80000000); // no WS_VISIBLE
        p.ExStyle=0x08000080; // WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW
        p.Width=1000; p.Height=800;
        CreateHandle(p);
        TestNode.Handle=Handle;
    }
}

public static class ChatLayoutFixture
{
    public static void FixtureRun() {
        TestNode.Fixture("closed");
        var ready=new System.Threading.ManualResetEvent(false);
        var t=new System.Threading.Thread(delegate() {
            var frame=new FixtureHandle();
            frame.Start();
            ready.Set();
            System.Windows.Forms.Application.Run();
            GC.KeepAlive(frame);
        });
        t.IsBackground=true;
        t.SetApartmentState(System.Threading.ApartmentState.STA);
        t.Start();
        if (!ready.WaitOne(4000)) throw new Exception("fixture unavailable");
        var results = new Dictionary<string,object>();
        var json = new JavaScriptSerializer();
        foreach(string layout in new[]{"window","full","profile","two","unclear","feed","empty","scroll","wrong","missing",
            "new","nestedZoom","nestedTitle","nested","nestedScroll","nestedFeed","nestedForeign","nestedWrong","nestedAside","nestedUnmarked","nestedChanged"}) {
            TestNode.Fixture(layout);
            var frame=AutomationElement.FromHandle(TestNode.Handle);
            var page=frame.FindFirst(TreeScope.Children,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Document));
            int checks=0;
            results[layout]=json.DeserializeObject(SaathiReader.ReadLinkedIn(page,()=>{
                if(layout=="nestedChanged" && ++checks==4) TestNode.Location="https://www.linkedin.com/feed/";
                return true;
            }));
        }
        results["edited"]=TestNode.Typed;
        results["other"]=TestNode.Private;
        results["title"]=TestNode.Title;
        Console.WriteLine(json.Serialize(results));
    }
}
'@
$source = Get-Content -LiteralPath (Join-Path $PSScriptRoot '../resources/app-chats.ps1') -Raw
$source = $source.Substring($source.IndexOf('using System;'))
$source = $source.Substring(0,$source.IndexOf("'@"))
$source = "using System.Windows.Automation.Provider;" + $source
Add-Type -TypeDefinition ($source + $fixture) -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, UIAutomationProvider, WindowsBase, System.Web.Extensions, System.Windows.Forms
[ChatLayoutFixture]::FixtureRun()
